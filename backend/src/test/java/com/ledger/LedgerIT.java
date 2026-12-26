package com.ledger;

import com.ledger.api.dto.ReconciliationReport;
import com.ledger.api.dto.TransferRequest;
import com.ledger.api.dto.TransferResponse;
import com.ledger.service.OutboxRelayService;
import com.ledger.service.ReconciliationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.core.KafkaTemplate;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

@Import(TestcontainersConfiguration.class)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "ledger.outbox.poll-delay-ms=600000",
                "ledger.reconciliation.interval-ms=600000",
                "spring.datasource.hikari.connection-timeout=15000",
                "spring.datasource.hikari.connection-init-sql=SET lock_timeout = '15000ms'"
        }
)
class LedgerIT {

    private static final UUID TREASURY_ID = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID ALICE_ID    = UUID.fromString("00000000-0000-0000-0000-000000000002");
    private static final UUID BOB_ID      = UUID.fromString("00000000-0000-0000-0000-000000000003");
    private static final UUID MERCHANT_ID = UUID.fromString("00000000-0000-0000-0000-000000000004");

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    @LocalServerPort
    private int port;

    @Autowired
    private JdbcClient jdbcClient;

    @Autowired
    private JsonMapper jsonMapper;

    @Autowired
    private OutboxRelayService outboxRelayService;

    @Autowired
    private ReconciliationService reconciliationService;

    @Autowired
    private KafkaTemplate<String, String> kafkaTemplate;

    @BeforeEach
    void resetLedgerState() {
        // TRUNCATE resets data cleanly without firing row-level BEFORE DELETE immutability triggers
        jdbcClient.sql("""
                TRUNCATE TABLE processed_events, outbox_events, ledger_lines, journal_entries, accounts CASCADE
                """).update();

        jdbcClient.sql("""
                INSERT INTO accounts (id, account_code, owner_name, account_type, currency, balance_snapshot, allow_negative, version)
                VALUES
                    (:treasury, 'TREASURY-POOL', 'Platform Clearing Pool', 'LIABILITY', 'INR', -15000.0000, TRUE,  0),
                    (:alice,    'USER-ALICE',    'Alice Sharma',           'LIABILITY', 'INR',  10000.0000, FALSE, 0),
                    (:bob,      'USER-BOB',      'Bob Verma',              'LIABILITY', 'INR',   5000.0000, FALSE, 0),
                    (:merchant, 'MERCHANT-DEMO', 'Demo Store Pvt Ltd',     'LIABILITY', 'INR',      0.0000, FALSE, 0)
                """)
                .param("treasury", TREASURY_ID)
                .param("alice", ALICE_ID)
                .param("bob", BOB_ID)
                .param("merchant", MERCHANT_ID)
                .update();

        jdbcClient.sql("""
                INSERT INTO journal_entries (id, idempotency_key, request_hash, currency, reference_note, status, response_snapshot)
                VALUES (
                    '10000000-0000-0000-0000-000000000001',
                    'OPENING-SEED-001',
                    REPEAT('0', 64),
                    'INR',
                    'Opening seed',
                    'POSTED',
                    '{"status":"POSTED","note":"opening seed"}'::jsonb
                )
                """).update();

        jdbcClient.sql("""
                INSERT INTO ledger_lines (id, journal_entry_id, account_id, direction, amount)
                VALUES
                    ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', :treasury, 'DEBIT',  15000.0000),
                    ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', :alice,    'CREDIT', 10000.0000),
                    ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', :bob,      'CREDIT',  5000.0000)
                """)
                .param("treasury", TREASURY_ID)
                .param("alice", ALICE_ID)
                .param("bob", BOB_ID)
                .update();
    }

    @Test
    void transfer_balancesDebitAndCredit_andWritesOutboxAtomically() throws Exception {
        HttpResponse<String> resp = postTransfer("it-atomic-1",
                new TransferRequest(ALICE_ID, BOB_ID, new BigDecimal("500.00"), "INR", "Atomic check"));

        assertThat(resp.statusCode()).isEqualTo(201);
        assertThat(resp.headers().firstValue("X-Idempotent-Replay")).contains("false");

        TransferResponse body = jsonMapper.readValue(resp.body(), TransferResponse.class);
        assertThat(body.sourceBalanceAfter()).isEqualByComparingTo("9500.0000");
        assertThat(body.destinationBalanceAfter()).isEqualByComparingTo("5500.0000");

        Integer lineCount = jdbcClient.sql("SELECT COUNT(*) FROM ledger_lines WHERE journal_entry_id = :id")
                .param("id", body.journalEntryId())
                .query(Integer.class)
                .single();
        assertThat(lineCount).isEqualTo(2);

        String outboxStatus = jdbcClient.sql("SELECT status FROM outbox_events WHERE aggregate_id = :id")
                .param("id", body.journalEntryId())
                .query(String.class)
                .single();
        assertThat(outboxStatus).isEqualTo("PENDING");
    }

    @Test
    void duplicateIdempotencyKey_samePayload_replaysWithoutDoubleDebit() throws Exception {
        String key = "it-replay-" + UUID.randomUUID();
        TransferRequest req = new TransferRequest(ALICE_ID, BOB_ID, new BigDecimal("750.00"), "INR", "Retry safe");

        HttpResponse<String> first = postTransfer(key, req);
        HttpResponse<String> second = postTransfer(key, req);

        assertThat(first.statusCode()).isEqualTo(201);
        assertThat(second.statusCode()).isEqualTo(200);
        assertThat(second.headers().firstValue("X-Idempotent-Replay")).contains("true");

        TransferResponse firstBody = jsonMapper.readValue(first.body(), TransferResponse.class);
        TransferResponse secondBody = jsonMapper.readValue(second.body(), TransferResponse.class);
        assertThat(secondBody.journalEntryId()).isEqualTo(firstBody.journalEntryId());
        assertThat(getBalance(ALICE_ID)).isEqualByComparingTo("9250.0000");
        assertThat(getBalance(BOB_ID)).isEqualByComparingTo("5750.0000");
    }

    @Test
    void duplicateIdempotencyKey_differentPayload_returns409Conflict() throws Exception {
        String key = "it-conflict-" + UUID.randomUUID();
        HttpResponse<String> first = postTransfer(key,
                new TransferRequest(ALICE_ID, BOB_ID, new BigDecimal("200.00"), "INR", "Original"));
        HttpResponse<String> tampered = postTransfer(key,
                new TransferRequest(ALICE_ID, BOB_ID, new BigDecimal("999.00"), "INR", "Original"));

        assertThat(first.statusCode()).isEqualTo(201);
        assertThat(tampered.statusCode()).isEqualTo(409);
        assertThat(tampered.body()).contains("Idempotency Conflict");
        assertThat(getBalance(ALICE_ID)).isEqualByComparingTo("9800.0000");
    }

    @Test
    void fiftyConcurrentTransfers_onSameHotAccount_neverGoNegativeOrLoseUpdates() throws Exception {
        int threads = 50;
        BigDecimal each = new BigDecimal("500.00"); // Alice has ₹10,000 -> at most 20 succeed
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch go = new CountDownLatch(1);

        AtomicInteger created201 = new AtomicInteger();
        AtomicInteger blocked422 = new AtomicInteger();
        AtomicInteger contention503 = new AtomicInteger();
        AtomicInteger unexpected = new AtomicInteger();
        List<Future<?>> futures = new ArrayList<>(threads);

        String batchPrefix = "it-hot-" + UUID.randomUUID();
        for (int i = 0; i < threads; i++) {
            final String key = batchPrefix + "-" + i;
            futures.add(pool.submit(() -> {
                ready.countDown();
                try {
                    go.await();
                    HttpResponse<String> res = postTransfer(key,
                            new TransferRequest(ALICE_ID, BOB_ID, each, "INR", "Hot burst"));
                    switch (res.statusCode()) {
                        case 201 -> created201.incrementAndGet();
                        case 422 -> blocked422.incrementAndGet();
                        case 503 -> contention503.incrementAndGet();
                        default -> unexpected.incrementAndGet();
                    }
                } catch (Exception ex) {
                    unexpected.incrementAndGet();
                }
            }));
        }

        assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
        go.countDown(); // Release all 50 threads at the exact same instant
        for (Future<?> f : futures) {
            f.get(30, TimeUnit.SECONDS);
        }
        pool.shutdown();

        BigDecimal aliceAfter = getBalance(ALICE_ID);
        BigDecimal bobAfter = getBalance(BOB_ID);
        BigDecimal expectedDebited = each.multiply(BigDecimal.valueOf(created201.get()));

        assertThat(unexpected.get()).isZero();
        assertThat(created201.get()).isBetween(1, 20);
        assertThat(created201.get() + blocked422.get() + contention503.get()).isEqualTo(threads);
        assertThat(aliceAfter).isGreaterThanOrEqualTo(BigDecimal.ZERO);
        assertThat(new BigDecimal("10000.0000").subtract(aliceAfter)).isEqualByComparingTo(expectedDebited);
        assertThat(bobAfter.subtract(new BigDecimal("5000.0000"))).isEqualByComparingTo(expectedDebited);

        ReconciliationReport report = reconciliationService.runReconciliation();
        assertThat(report.status()).isEqualTo("MATCHED");
        assertThat(report.driftedAccounts()).isEmpty();
        assertThat(report.unbalancedJournalEntryIds()).isEmpty();
    }

    @Test
    void bidirectionalTransfers_withSortedLocking_avoidDeadlocks() throws Exception {
        int pairs = 20; // 20 A->B and 20 B->A simultaneously
        ExecutorService pool = Executors.newFixedThreadPool(pairs * 2);
        CountDownLatch ready = new CountDownLatch(pairs * 2);
        CountDownLatch go = new CountDownLatch(1);
        AtomicInteger unexpectedErrors = new AtomicInteger();
        AtomicInteger succeeded = new AtomicInteger();
        List<Future<?>> futures = new ArrayList<>();

        String prefix = "it-bidir-" + UUID.randomUUID();
        for (int i = 0; i < pairs; i++) {
            final int idx = i;
            futures.add(pool.submit(() -> runConcurrentLeg(prefix + "-ab-" + idx, ALICE_ID, BOB_ID,
                    new BigDecimal("50.00"), ready, go, succeeded, unexpectedErrors)));
            futures.add(pool.submit(() -> runConcurrentLeg(prefix + "-ba-" + idx, BOB_ID, ALICE_ID,
                    new BigDecimal("50.00"), ready, go, succeeded, unexpectedErrors)));
        }

        assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
        go.countDown();
        for (Future<?> f : futures) {
            f.get(30, TimeUnit.SECONDS);
        }
        pool.shutdown();

        assertThat(unexpectedErrors.get()).isZero();
        assertThat(succeeded.get()).isEqualTo(pairs * 2);
        assertThat(getBalance(ALICE_ID)).isEqualByComparingTo("10000.0000");
        assertThat(getBalance(BOB_ID)).isEqualByComparingTo("5000.0000");
        assertThat(reconciliationService.runReconciliation().status()).isEqualTo("MATCHED");
    }

    @Test
    void outboxRelay_publishesToKafka_andConsumerDeduplicatesRedelivery() throws Exception {
        HttpResponse<String> resp = postTransfer("it-outbox-1",
                new TransferRequest(ALICE_ID, MERCHANT_ID, new BigDecimal("300.00"), "INR", "Outbox E2E"));
        assertThat(resp.statusCode()).isEqualTo(201);
        TransferResponse posted = jsonMapper.readValue(resp.body(), TransferResponse.class);

        UUID eventId = jdbcClient.sql("SELECT id FROM outbox_events WHERE aggregate_id = :id")
                .param("id", posted.journalEntryId())
                .query(UUID.class)
                .single();
        String payloadJson = jdbcClient.sql("SELECT payload_json::text FROM outbox_events WHERE id = :id")
                .param("id", eventId)
                .query(String.class)
                .single();

        // Explicitly trigger relay (background timer is paused for deterministic testing)
        outboxRelayService.relayPendingEvents();

        await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> {
            String status = jdbcClient.sql("SELECT status FROM outbox_events WHERE id = :id")
                    .param("id", eventId)
                    .query(String.class)
                    .single();
            Integer processed = jdbcClient.sql(
                            "SELECT COUNT(*) FROM processed_events WHERE event_id = :eventId")
                    .param("eventId", eventId)
                    .query(Integer.class)
                    .single();
            assertThat(status).isEqualTo("PUBLISHED");
            assertThat(processed).isEqualTo(1);
        });

        // Simulate Kafka at-least-once redelivery of the exact same event payload
        kafkaTemplate.send("ledger.transfers.completed", posted.journalEntryId().toString(), payloadJson)
                .get(5, TimeUnit.SECONDS);

        // Allow consumer to poll the duplicate, then confirm processed_events still holds exactly 1 row
        Thread.sleep(1500);
        Integer countAfterDuplicate = jdbcClient.sql(
                        "SELECT COUNT(*) FROM processed_events WHERE event_id = :eventId")
                .param("eventId", eventId)
                .query(Integer.class)
                .single();
        assertThat(countAfterDuplicate).isEqualTo(1);
    }

    private void runConcurrentLeg(String key, UUID from, UUID to, BigDecimal amount,
                                  CountDownLatch ready, CountDownLatch go,
                                  AtomicInteger succeeded, AtomicInteger unexpected) {
        ready.countDown();
        try {
            go.await();
            HttpResponse<String> res = postTransfer(key, new TransferRequest(from, to, amount, "INR", "bidir"));
            if (res.statusCode() == 201) {
                succeeded.incrementAndGet();
            } else {
                unexpected.incrementAndGet();
            }
        } catch (Exception ex) {
            unexpected.incrementAndGet();
        }
    }

    private HttpResponse<String> postTransfer(String idempotencyKey, TransferRequest payload) throws Exception {
        String json = jsonMapper.writeValueAsString(payload);
        HttpRequest req = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port + "/api/v1/transfers"))
                .timeout(Duration.ofSeconds(20))
                .header("Content-Type", "application/json")
                .header("Idempotency-Key", idempotencyKey)
                .POST(HttpRequest.BodyPublishers.ofString(json))
                .build();
        return httpClient.send(req, HttpResponse.BodyHandlers.ofString());
    }

    private BigDecimal getBalance(UUID accountId) {
        return jdbcClient.sql("SELECT balance_snapshot FROM accounts WHERE id = :id")
                .param("id", accountId)
                .query(BigDecimal.class)
                .single();
    }
}