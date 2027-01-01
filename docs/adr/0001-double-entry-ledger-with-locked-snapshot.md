# ADR 0001: Immutable Double-Entry Journal with Locked Balance Snapshot

* **Status:** Accepted
* **Date:** 2026-12-26
* **Applies to:** `V1__init_ledger.sql`, `TransferService`, `ReversalService`, `ReconciliationService`

## Context
A naive payment API stores only a mutable `accounts.balance` column and updates it in place (`UPDATE accounts SET balance = balance - ?`). While simple, that design leaves no cryptographic or accounting audit trail, hides silent rounding/race bugs, cannot explain *why* a balance changed, and encourages destructive `DELETE`/`UPDATE` fixes when reversals occur.

Conversely, computing balances solely by running `SUM(amount)` over `ledger_lines` on every transfer read creates severe latency growth as history scales into millions of rows.

## Decision
We use a **hybrid immutable double-entry ledger**:
1. Every financial mutation inserts an immutable `journal_entries` header plus balanced `ledger_lines` rows (`DEBIT` total strictly equals `CREDIT` total in the same currency).
2. `accounts.balance_snapshot` stores a materialized `NUMERIC(19,4)` balance updated atomically inside the same database transaction that inserts the journal lines.
3. Database `BEFORE UPDATE OR DELETE` triggers (`trg_ledger_lines_immutable`, `trg_journal_entries_immutable`) enforce append-only integrity—even ad-hoc SQL edits cannot alter posted lines or financial fields. Only `POSTED -> REVERSED` status transitions are permitted on `journal_entries`.
4. Corrections append a compensating reversal entry (`ReversalService`) with flipped `DEBIT`/`CREDIT` lines rather than deleting prior entries.
5. Account classes follow standard accounting polarity (`LIABILITY` customer wallets: `CREDIT` increases, `DEBIT` decreases; `ASSET`/`EXPENSE` invert that rule).
6. Scheduled and on-demand reconciliation (`ReconciliationService`) independently verifies global zero-sum balance per currency, per-entry balance, and `balance_snapshot == derived_balance` for every account.

## Alternatives Considered
* **Direct balance updates only:** Rejected — loses auditability, hides drift, and blocks safe reversals.
* **Pure derived balances (no snapshot):** Rejected for hot transfer paths — full scans or large indexed aggregates add contention while holding row locks.
* **Event-sourced ledger in Kafka as source of truth:** Rejected — complicates atomic overdraft checks (`balance >= 0`) and strict ACID consistency without dedicated stream-state infrastructure.

## Consequences & Trade-Offs
* **Positive:** O(1) balance reads during transfers, full accounting traceability, DB-enforced immutability, and automated drift detection.
* **Trade-Off:** Slightly higher write amplification (4 inserts + 2 updates per transfer across `journal_entries`, `ledger_lines`, `outbox_events`, and `accounts`).
* **Risk mitigation:** All monetary math uses `BigDecimal` (scale 4) and `NUMERIC(19,4)`; excess decimal precision is rejected instead of silently rounded.

## What Breaks First at 10× Scale
* `ledger_lines` table growth and full-table reconciliation scans.
* **Next step:** Monthly range partitioning on `ledger_lines(created_at)` plus incremental checkpoint snapshots so reconciliation only aggregates rows since the last verified close.

## Verification
* DB immutability triggers (`V1__init_ledger.sql`), `LedgerIT#transfer_balancesDebitAndCredit_andWritesOutboxAtomically`, and `POST /api/v1/reconciliation/run`.