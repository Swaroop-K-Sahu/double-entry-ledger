
-- Accounts Table
-- Description : Holds the locked materialized balance_snapshot + chart-of-accounts type
CREATE TABLE accounts (
    id               UUID PRIMARY KEY,
    account_code     VARCHAR(32)    NOT NULL UNIQUE,
    owner_name       VARCHAR(120)   NOT NULL,
    account_type     VARCHAR(16)    NOT NULL CHECK (account_type IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE')),
    currency         CHAR(3)        NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
    balance_snapshot NUMERIC(19, 4) NOT NULL DEFAULT 0.0000,
    allow_negative   BOOLEAN        NOT NULL DEFAULT FALSE,
    version          BIGINT         NOT NULL DEFAULT 0,
    created_at       TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_accounts_non_negative CHECK (allow_negative OR balance_snapshot >= 0)
);

-- Journal header table
-- Holds the authoritative idempotency guard with cached JSON response
CREATE TABLE journal_entries (
    id                UUID PRIMARY KEY,
    idempotency_key   VARCHAR(128) NOT NULL UNIQUE,
    request_hash      CHAR(64)     NOT NULL,
    currency          CHAR(3)      NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
    reference_note    VARCHAR(255),
    status            VARCHAR(16)  NOT NULL CHECK (status IN ('POSTED', 'REVERSED')),
    reversal_of_id    UUID         REFERENCES journal_entries (id),
    response_snapshot JSONB        NOT NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Indexes on Journal Entries Table
CREATE INDEX idx_journal_entries_created ON journal_entries (created_at DESC);
CREATE INDEX idx_journal_entries_reversal_of ON journal_entries (reversal_of_id)
    WHERE reversal_of_id IS NOT NULL;

-- Ledger Entry Lines
-- Every journal_entry sums DEBIT == CREDIT in service layer
CREATE TABLE ledger_lines (
    id               UUID PRIMARY KEY,
    journal_entry_id UUID           NOT NULL REFERENCES journal_entries (id),
    account_id       UUID           NOT NULL REFERENCES accounts (id),
    direction        VARCHAR(6)     NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
    amount           NUMERIC(19, 4) NOT NULL CHECK (amount > 0),
    created_at       TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ledger_lines_account_created ON ledger_lines (account_id, created_at DESC);
CREATE INDEX idx_ledger_lines_entry ON ledger_lines (journal_entry_id);

-- Transactional Outbox Events Table
-- Holds the outbox events details
CREATE TABLE outbox_events (
    id           UUID PRIMARY KEY,
    aggregate_id UUID         NOT NULL,
    event_type   VARCHAR(64)  NOT NULL,
    topic        VARCHAR(128) NOT NULL,
    payload_json JSONB        NOT NULL,
    status       VARCHAR(16)  NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PUBLISHED', 'FAILED')),
    retry_count  INT          NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    last_error   TEXT,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ
);

-- Partial index keeps outbox polling fast even after millions of historical PUBLISHED rows
CREATE INDEX idx_outbox_pending ON outbox_events (created_at)
    WHERE status = 'PENDING';

-- Processed Events Table
-- Holds all the events that are already processed
CREATE TABLE processed_events (
    event_id       UUID         NOT NULL,
    consumer_group VARCHAR(128) NOT NULL,
    processed_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    PRIMARY KEY (event_id, consumer_group)
);

-- Database-level immutability guards
CREATE OR REPLACE FUNCTION prevent_ledger_line_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'ledger_lines is append-only; % operations are forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ledger_lines_immutable
    BEFORE UPDATE OR DELETE ON ledger_lines
    FOR EACH ROW EXECUTE FUNCTION prevent_ledger_line_mutation();

CREATE OR REPLACE FUNCTION prevent_journal_entry_tampering()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'journal_entries is immutable; DELETE is forbidden';
    END IF;

    -- Allow only POSTED -> REVERSED status transition; block changes to financial/idempotency fields
    IF NEW.id <> OLD.id
       OR NEW.idempotency_key <> OLD.idempotency_key
       OR NEW.request_hash <> OLD.request_hash
       OR NEW.currency <> OLD.currency
       OR NEW.response_snapshot <> OLD.response_snapshot
       OR NEW.created_at <> OLD.created_at
       OR OLD.status = 'REVERSED'
       OR NEW.status NOT IN ('POSTED', 'REVERSED') THEN
        RAISE EXCEPTION 'Only POSTED -> REVERSED status transitions are allowed on journal_entries';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_journal_entries_immutable
    BEFORE UPDATE OR DELETE ON journal_entries
    FOR EACH ROW EXECUTE FUNCTION prevent_journal_entry_tampering();