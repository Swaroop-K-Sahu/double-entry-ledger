package com.ledger.service;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.ledger.api.dto.LiveLedgerEvent;
import com.ledger.config.KafkaTopicConfig;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.Header;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.support.Acknowledgment;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;

@Service
public class TransferAuditConsumer {

    public static final String CONSUMER_GROUP = "ledger-audit-projector";

    private static final Logger log = LoggerFactory.getLogger(TransferAuditConsumer.class);

    private final JdbcClient jdbcClient;
    private final TransactionTemplate transactionTemplate;
    private final JsonMapper jsonMapper;
    private final LedgerEventHub eventHub;
    private final Counter processedCounter;
    private final Counter duplicatesCounter;

    public TransferAuditConsumer(
            JdbcClient jdbcClient,
            TransactionTemplate transactionTemplate,
            JsonMapper jsonMapper,
            LedgerEventHub eventHub,
            MeterRegistry meterRegistry
    ) {
        this.jdbcClient = jdbcClient;
        this.transactionTemplate = transactionTemplate;
        this.jsonMapper = jsonMapper;
        this.eventHub = eventHub;
        this.processedCounter = Counter.builder("ledger.consumer.processed")
                .description("Unique Kafka ledger events processed")
                .register(meterRegistry);
        this.duplicatesCounter = Counter.builder("ledger.consumer.duplicates")
                .description("Duplicate Kafka ledger events skipped via processed_events")
                .register(meterRegistry);
    }

    @KafkaListener(topics = KafkaTopicConfig.TRANSFERS_TOPIC, groupId = CONSUMER_GROUP)
    public void onTransferEvent(ConsumerRecord<String, String> record, Acknowledgment acknowledgment) {
        EventEnvelope envelope;
        try {
            envelope = jsonMapper.readValue(record.value(), EventEnvelope.class);
        } catch (JacksonException ex) {
            log.error("Skipping unreadable payload on topic={} partition={} offset={}",
                    record.topic(), record.partition(), record.offset(), ex);
            acknowledgment.acknowledge();
            return;
        }

        UUID eventId = resolveEventId(record, envelope);
        if (eventId == null) {
            log.error("Skipping event without valid event_id on partition={} offset={}",
                    record.partition(), record.offset());
            acknowledgment.acknowledge();
            return;
        }

        String eventType = resolveEventType(record, envelope);

        // Atomic deduplication inside a DB transaction.
        Boolean newlyProcessed = transactionTemplate.execute(status -> {
            int inserted = jdbcClient.sql("""
                    INSERT INTO processed_events (event_id, consumer_group, processed_at)
                    VALUES (:eventId, :consumerGroup, NOW())
                    ON CONFLICT (event_id, consumer_group) DO NOTHING
                    """)
                    .param("eventId", eventId)
                    .param("consumerGroup", CONSUMER_GROUP)
                    .update();

            return inserted == 1;
        });

        if (Boolean.TRUE.equals(newlyProcessed)) {
            processedCounter.increment();
            LiveLedgerEvent liveEvent = new LiveLedgerEvent(
                    eventId,
                    eventType,
                    envelope.journalEntryId() != null ? envelope.journalEntryId() : envelope.reversalEntryId(),
                    envelope.amount(),
                    envelope.currency(),
                    envelope.referenceNote() != null ? envelope.referenceNote() : envelope.reason(),
                    envelope.postedAt() != null ? envelope.postedAt()
                            : (envelope.reversedAt() != null ? envelope.reversedAt() : Instant.now()),
                    record.partition(),
                    record.offset()
            );

            // Broadcasting strictly AFTER DB commit
            eventHub.broadcast(liveEvent);
            log.info("Processed {} eventId={} partition={} offset={}",
                    eventType, eventId, record.partition(), record.offset());
        } else {
            duplicatesCounter.increment();
            log.info("Skipped duplicate Kafka event {} (already in processed_events)", eventId);
        }

        acknowledgment.acknowledge();
    }

    private static UUID resolveEventId(ConsumerRecord<String, String> record, EventEnvelope envelope) {
        Header header = record.headers().lastHeader("event_id");
        if (header != null && header.value() != null) {
            try {
                return UUID.fromString(new String(header.value(), StandardCharsets.UTF_8));
            } catch (IllegalArgumentException ignored) {
                // Fall back to JSON payload field
            }
        }
        return envelope.eventId();
    }

    private static String resolveEventType(ConsumerRecord<String, String> record, EventEnvelope envelope) {
        Header header = record.headers().lastHeader("event_type");
        if (header != null && header.value() != null) {
            return new String(header.value(), StandardCharsets.UTF_8);
        }
        return envelope.reversalEntryId() != null ? "TRANSFER_REVERSED" : "TRANSFER_POSTED";
    }

    // Handles both TransferPostedEvent and TransferReversedEvent payloads cleanly
    @JsonIgnoreProperties(ignoreUnknown = true)
    private record EventEnvelope(
            UUID eventId,
            UUID journalEntryId,
            UUID reversalEntryId,
            BigDecimal amount,
            String currency,
            String referenceNote,
            String reason,
            Instant postedAt,
            Instant reversedAt
    ) {}
}