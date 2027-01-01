# Double-Entry Distributed Ledger

A production-style double-entry payment ledger built with **Java 25 LTS**, **Spring Boot 4.2.1**, **PostgreSQL 18**, **Valkey 9.0**, **Apache Kafka 4.4.0**, and a **React 19 + Vite 8 + Tailwind CSS 4** interactive workbench.

Designed to prove correctness under concurrency, network retries, and partial broker outages—not just happy-path CRUD.

![Ledger CI](https://github.com/Swaroop-K-Sahu/double-entry-ledger/actions/workflows/ci.yml/badge.svg)
![Java 25](https://img.shields.io/badge/Java-25%20LTS-0f172a)
![Spring Boot 4.2.1](https://img.shields.io/badge/Spring%20Boot-4.2.1-047857)
![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18-1d4ed8)
![Kafka 4.4.0](https://img.shields.io/badge/Kafka-4.4.0-111827)

* **Live Demo:** `https://double-entry-ledger.eldrago2000.workers.dev/` *(backend may take ~45–60 s to wake)*

---

## Architecture

```text
React 19 Workbench (Cloudflare Pages)
        │  REST (Idempotency-Key) + SSE (/api/v1/stream/events)
        ▼
Spring Boot 4.2.1 API (JDK 25, Virtual Threads, HikariCP capped)
   ├── 1. Fast-path claim ──────► Valkey 9.0 (SET NX EX + Lua compare-and-delete)
   ├── 2. Single ACID tx ───────► PostgreSQL 18
   │      • Ascending-UUID SELECT ... FOR UPDATE (prevents AB-BA deadlocks)
   │      • journal_entries + balanced ledger_lines + accounts.balance_snapshot
   │      • outbox_events (PENDING) written atomically
   │      • Append-only BEFORE UPDATE/DELETE immutability triggers
   ├── 3. Outbox Relay ─────────► FOR UPDATE SKIP LOCKED ──► Apache Kafka 4.4.0
   │      (exponential backoff on outage; DLQ on poison messages)
   └── 4. Audit Consumer ───────► processed_events (ON CONFLICT DO NOTHING)
                                        │ (broadcasts strictly AFTER DB commit)
                                        ▼
                                 Live SSE Stream ──► Connected Browsers