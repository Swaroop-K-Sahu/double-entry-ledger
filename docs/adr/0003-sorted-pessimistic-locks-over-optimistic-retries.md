# ADR 0003: Ascending-UUID Pessimistic Row Locking over Optimistic Retries

* **Status:** Accepted
* **Date:** 2026-12-26
* **Applies to:** `AccountRepository`, `TransferService`, `ReversalService`

## Context
Financial transfers frequently target **hot accounts** (e.g., merchant payout wallets, clearing pools, or concurrent flash-sale checkouts). Under 50 simultaneous requests touching the same account:
* Unsynchronized updates cause lost updates and negative balances.
* Concurrent bidirectional transfers (`A -> B` and `B -> A`) cause AB-BA deadlocks if each transaction locks its source account before its destination account.

## Decision
We run under PostgreSQL's default `READ COMMITTED` isolation level and acquire **two-step pessimistic row locks (`SELECT ... FOR UPDATE`) strictly in ascending UUID order**:
1. Sort `{sourceAccountId, destinationAccountId}` lexicographically (`firstId = min`, `secondId = max`).
2. Lock `firstId`, then `secondId` individually via `AccountRepository#findByIdForUpdate` with a **3,000 ms lock timeout** (`jakarta.persistence.lock.timeout`).
3. Keep Valkey idempotency lookups strictly outside `TransactionTemplate` so cache latency never holds row locks open.
4. Keep the JPA `@Version` column on `accounts` as an additional defensive safeguard alongside pessimistic locking.
5. Map lock timeouts (`PessimisticLockingFailureException`) cleanly to HTTP `503 Service Unavailable` with `Retry-After: 1` so clients retry safely using the exact same `Idempotency-Key`.

## Alternatives Considered
* **Optimistic locking (`@Version` + retry loop):** Works well on low-contention rows, but on a hot account with 50 simultaneous writers, ~49 fail and retry repeatedly—causing tail-latency spikes, wasted CPU, and retry storms.
* **PostgreSQL `SERIALIZABLE` isolation:** Simplifies anomaly reasoning, but triggers serialization failure rollbacks (`40001`) under heavy hot-row contention that still require application-wide retry choreography.
* **Distributed lock in Valkey (e.g., Redlock):** Unnecessary extra moving part when all account rows live inside a single authoritative ACID PostgreSQL instance; adds GC-pause and lock-expiry split-brain edge cases.

## Consequences & Trade-Offs
* **Positive:** High first-attempt commit success under hot-row bursts, predictable queuing behaviour, and avoidance of AB-BA lock-order deadlocks on account rows (assuming all writers lock in ascending UUID order).
* **Trade-Off:** Transfers sharing an account serialize on that row lock, capping single-account throughput to roughly `1 / tx_duration_ms`. Also note: `ReversalService` locks the `journal_entries` header first to block concurrent double-reversals, then locks accounts in ascending UUID order.

## What Breaks First at 10× Scale
* Single hot clearing/treasury pool account becoming a global serialization bottleneck, plus HikariCP connection pool exhaustion if lock wait queues grow unbounded.
* **Next step:** **Account sharding (sub-accounts)** for high-volume pool/merchant accounts (e.g., splitting `TREASURY-POOL` into 16–32 buckets with periodic rollup) and bulkheading hot transfers away from standard user traffic.

## Verification
* `LedgerIT#fiftyConcurrentTransfers_onSameHotAccount_neverGoNegativeOrLoseUpdates`
* `LedgerIT#bidirectionalTransfers_withSortedLocking_avoidDeadlocks`
* Mixed-load test in `infra/k6/transfer-load-test.js`