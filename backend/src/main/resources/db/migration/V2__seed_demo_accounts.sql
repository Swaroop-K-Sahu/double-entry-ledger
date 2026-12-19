-- Sample Data for development and testing

INSERT INTO accounts (id, account_code, owner_name, account_type, currency, balance_snapshot, allow_negative, version)
VALUES
    ('00000000-0000-0000-0000-000000000001', 'TREASURY-POOL', 'Platform Clearing Pool', 'LIABILITY', 'INR', -15000.0000, TRUE,  0),
    ('00000000-0000-0000-0000-000000000002', 'USER-ALICE',    'Alice Sharma',           'LIABILITY', 'INR',  10000.0000, FALSE, 0),
    ('00000000-0000-0000-0000-000000000003', 'USER-BOB',      'Bob Verma',              'LIABILITY', 'INR',   5000.0000, FALSE, 0),
    ('00000000-0000-0000-0000-000000000004', 'MERCHANT-DEMO', 'Demo Store Pvt Ltd',     'LIABILITY', 'INR',      0.0000, FALSE, 0);


INSERT INTO journal_entries (id, idempotency_key, request_hash, currency, reference_note, status, response_snapshot)
VALUES (
    '10000000-0000-0000-0000-000000000001',
    'OPENING-SEED-001',
    REPEAT('0', 64),
    'INR',
    'Initial demo wallet funding',
    'POSTED',
    '{"status":"POSTED","note":"opening seed"}'::jsonb
);

INSERT INTO ledger_lines (id, journal_entry_id, account_id, direction, amount)
VALUES
    ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'DEBIT',  15000.0000),
    ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'CREDIT', 10000.0000),
    ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'CREDIT',  5000.0000);