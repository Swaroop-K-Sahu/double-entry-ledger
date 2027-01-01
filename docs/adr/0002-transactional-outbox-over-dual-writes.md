# ADR 0002: Transactional Outbox Pattern (`SKIP LOCKED`) over Dual Writes

* **Status:** Accepted
* **Date:** 2026-12-26
* **Applies to:** `TransferService`, `OutboxRelayService`, `TransferAuditConsumer`

## Context
Every posted or reversed transfer must update PostgreSQL *and* publish an event to Kafka (`ledger.transfers.completed`) for downstream auditing and live UI streaming via SSE. Calling `kafkaTemplate.send()` directly inside the database transaction introduces the classic **dual-write problem**:
* If the DB commit fails *after* Kafka acknowledges the message, downstream consumers act on a phantom transfer that never existed.
* If Kafka is unreachable *after* the DB commits, the event is silently lost and downstream read models drift permanently.
* Holding a DB row lock while waiting on broker network latency stalls HikariCP connections under load.

## Decision
1. **Atomic local outbox:** `TransferService` and `ReversalService` write an `outbox_events` row (`status='PENDING'`) inside the exact same PostgreSQL transaction as `journal_entries` and `ledger_lines`. A partial index (`idx_outbox_pending` on `created_at WHERE status = 'PENDING'`) keeps polling cheap regardless of historical volume.
2. **Relay with `FOR UPDATE SKIP LOCKED`:** `OutboxRelayService` polls small batches using native PostgreSQL `FOR UPDATE SKIP LOCKED`, allowing multiple backend replicas to claim disjoint batches without blocking each other.
3. **Outage backoff & DLQ:** Transient broker timeouts back off exponentially (up to 15 s) and leave events `PENDING` rather than burning through retries during short Kafka restarts. Non-retriable failures (`SerializationException`, `RecordTooLargeException`, max retries) mark rows `FAILED` and perform a best-effort publish to `ledger.transfers.dlq`.
4. **At-least-once + idempotent consumer:** `TransferAuditConsumer` inserts `(event_id, consumer_group)` into `processed_events` with `ON CONFLICT DO NOTHING` inside a DB transaction and calls `acknowledgment.acknowledge()` only after commit. SSE broadcasts happen strictly *after* DB commit.

## Alternatives Considered
* **Direct dual writes in service layer:** Rejected — cannot preserve atomicity under partial failures or broker restarts.
* **Distributed 2PC / XA transactions:** Rejected — Kafka does not participate in traditional XA transactions with PostgreSQL, and 2PC adds severe coordinator failure modes and latency.
* **Debezium CDC reading Postgres WAL:** Strong production option for lower relay latency (~tens of ms) and zero polling load. Deferred here to keep the ₹0 deployment lean (no extra Kafka Connect JVM container), though the schema transitions cleanly to Debezium later.

## Consequences & Trade-Offs
* **Positive:** Transfer API stays available (`201 Created`) during temporary Kafka outages; backlog drains automatically on recovery; duplicates are safely ignored.
* **Trade-Off:** End-to-end event delivery adds polling latency (1–2 s locally) and requires periodic pruning/archival of old `PUBLISHED` rows.

## What Breaks First at 10× Scale
* Polling overhead and `outbox_events` bloat if millions of `PUBLISHED` rows accumulate without retention cleanup.
* **Next step:** Switch the relay to **Debezium CDC** reading the PostgreSQL logical replication slot, add scheduled retention archiving for `PUBLISHED` rows, and back `LedgerEventHub` with Valkey Pub/Sub so SSE fans out across multiple backend replicas.

## Verification
* `LedgerIT#outboxRelay_publishesToKafka_andConsumerDeduplicatesRedelivery`, plus live `docker compose stop kafka` outage/recovery test.