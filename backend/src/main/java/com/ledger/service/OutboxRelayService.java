package com.ledger.service;

import com.ledger.config.KafkaTopicConfig;
import com.ledger.domain.OutboxEvent;
import com.ledger.domain.OutboxStatus;
import com.ledger.repository.OutboxEventRepository;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.errors.InvalidTopicException;
import org.apache.kafka.common.errors.RecordTooLargeException;
import org.apache.kafka.common.errors.SerializationException;
import org.apache.kafka.common.header.internals.RecordHeader;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

@Service
public class OutboxRelayService {

    private static final Logger log = LoggerFactory.getLogger(OutboxRelayService.class);
    private static final int MAX_ERROR_LEN = 500;

    private final OutboxEventRepository outboxRepository;
    private final KafkaTemplate<String, String> kafkaTemplate;
    private final TransactionTemplate transactionTemplate;
    private final int batchSize;
    private final long sendTimeoutMs;
    private final int maxRetries;

    private final Counter publishedCounter;
    private final Counter dlqCounter;
    private final AtomicLong pendingGaugeValue = new AtomicLong(0);

    private final AtomicInteger consecutiveBrokerFailures = new AtomicInteger(0);
    private volatile Instant pausedUntil = Instant.EPOCH;

    public OutboxRelayService(
            OutboxEventRepository outboxRepository,
            KafkaTemplate<String, String> kafkaTemplate,
            TransactionTemplate transactionTemplate,
            MeterRegistry meterRegistry,
            @Value("${ledger.outbox.batch-size:25}") int batchSize,
            @Value("${ledger.outbox.send-timeout-ms:4000}") long sendTimeoutMs,
            @Value("${ledger.outbox.max-retries:10}") int maxRetries
    ) {
        this.outboxRepository = outboxRepository;
        this.kafkaTemplate = kafkaTemplate;
        this.transactionTemplate = transactionTemplate;
        this.batchSize = batchSize;
        this.sendTimeoutMs = sendTimeoutMs;
        this.maxRetries = maxRetries;

        this.publishedCounter = Counter.builder("ledger.outbox.published")
                .description("Outbox events successfully acknowledged by Kafka")
                .register(meterRegistry);
        this.dlqCounter = Counter.builder("ledger.outbox.dlq")
                .description("Outbox events marked FAILED or routed to DLQ")
                .register(meterRegistry);
        Gauge.builder("ledger.outbox.pending", pendingGaugeValue::get)
                .description("Approximate count of PENDING outbox events")
                .register(meterRegistry);
    }

    @Scheduled(fixedDelayString = "${ledger.outbox.poll-delay-ms:1000}")
    public void relayPendingEvents() {
        if (Instant.now().isBefore(pausedUntil)) {
            return;
        }
        transactionTemplate.executeWithoutResult(status -> processBatch());
    }

    private void processBatch() {
        List<OutboxEvent> batch = outboxRepository.claimPendingBatch(batchSize);
        if (batch.isEmpty()) {
            pendingGaugeValue.set(0);
            return;
        }

        for (OutboxEvent event : batch) {
            try {
                ProducerRecord<String, String> record = toRecord(event, event.getTopic());
                kafkaTemplate.send(record).get(sendTimeoutMs, TimeUnit.MILLISECONDS);

                event.setStatus(OutboxStatus.PUBLISHED);
                event.setPublishedAt(Instant.now());
                event.setLastError(null);
                publishedCounter.increment();
                consecutiveBrokerFailures.set(0);

            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                log.warn("Outbox relay interrupted while publishing event {}", event.getId());
                break;

            } catch (ExecutionException | TimeoutException ex) {
                Throwable root = unwrap(ex);
                String errorMsg = truncate(root.getClass().getSimpleName() + ": " + root.getMessage());
                event.setLastError(errorMsg);

                if (isNonRetriable(root)) {
                    handleNonRetriableFailure(event, errorMsg);
                    continue;
                }

                // Transient broker/network error: Skip the rest of items instead of making DB transaction wait on 25 consecutive timeouts.
                int failures = consecutiveBrokerFailures.incrementAndGet();
                int backoffSeconds = Math.min(2 * (1 << Math.min(failures - 1, 3)), 15);
                pausedUntil = Instant.now().plusSeconds(backoffSeconds);
                log.warn("Kafka unavailable while publishing outbox event {}; keeping PENDING and backing off {}s ({})",
                        event.getId(), backoffSeconds, errorMsg);
                break;
            }
        }

        outboxRepository.saveAll(batch);
        pendingGaugeValue.set(outboxRepository.countByStatus(OutboxStatus.PENDING));
    }

    private void handleNonRetriableFailure(OutboxEvent event, String errorMsg) {
        int retries = event.getRetryCount() + 1;
        event.setRetryCount(retries);

        if (retries >= maxRetries || errorMsg.startsWith("RecordTooLargeException")
                || errorMsg.startsWith("SerializationException")) {
            trySendToDlq(event);
            event.setStatus(OutboxStatus.FAILED);
            dlqCounter.increment();
            log.error("Outbox event {} marked FAILED after {} attempt(s): {}", event.getId(), retries, errorMsg);
        } else {
            log.warn("Non-transient publish failure for event {} (attempt {}/{}): {}",
                    event.getId(), retries, maxRetries, errorMsg);
        }
    }

    private void trySendToDlq(OutboxEvent event) {
        try {
            ProducerRecord<String, String> dlqRecord = toRecord(event, KafkaTopicConfig.TRANSFERS_DLQ_TOPIC);
            kafkaTemplate.send(dlqRecord).get(sendTimeoutMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        } catch (Exception ex) {
            log.error("Best-effort DLQ publish failed for event {}: {}", event.getId(), ex.getMessage());
        }
    }

    private ProducerRecord<String, String> toRecord(OutboxEvent event, String topic) {
        ProducerRecord<String, String> record = new ProducerRecord<>(
                topic,
                event.getAggregateId().toString(), // Partition key = journal entry ID
                event.getPayloadJson()
        );
        record.headers().add(new RecordHeader(
                "event_id", event.getId().toString().getBytes(StandardCharsets.UTF_8)));
        record.headers().add(new RecordHeader(
                "event_type", event.getEventType().getBytes(StandardCharsets.UTF_8)));
        return record;
    }

    private static boolean isNonRetriable(Throwable cause) {
        return cause instanceof SerializationException
                || cause instanceof RecordTooLargeException
                || cause instanceof InvalidTopicException
                || cause instanceof IllegalArgumentException;
    }

    private static Throwable unwrap(Throwable ex) {
        return (ex instanceof ExecutionException && ex.getCause() != null) ? ex.getCause() : ex;
    }

    private static String truncate(String s) {
        if (s == null) return "Unknown error";
        return s.length() <= MAX_ERROR_LEN ? s : s.substring(0, MAX_ERROR_LEN);
    }
}