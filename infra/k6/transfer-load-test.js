import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';

const ALICE_ID = '00000000-0000-0000-0000-000000000002';
const BOB_ID = '00000000-0000-0000-0000-000000000003';
const MERCHANT_ID = '00000000-0000-0000-0000-000000000004';

// Treat expected business outcomes (422 insufficient funds, 503 lock timeout) cleanly
http.setResponseCallback(http.expectedStatuses(200, 201, 422, 503));

const transfersCreated = new Counter('ledger_transfers_created_201');
const transfersReplayed = new Counter('ledger_transfers_replayed_200');
const overdraftsBlocked = new Counter('ledger_overdrafts_blocked_422');
const lockTimeouts = new Counter('ledger_lock_timeouts_503');
const unexpectedErrors = new Rate('ledger_unexpected_error_rate');
const reconMatched = new Rate('ledger_reconciliation_matched');

export const options = {
    scenarios: {
        hot_account_mix: {
            executor: 'ramping-vus',
            startVUs: 5,
            stages: [
                { duration: '10s', target: 25 }, // JIT warmup + ramp
                { duration: '30s', target: 50 }, // Sustained 50 concurrent VUs
                { duration: '10s', target: 0 },  // Graceful drain
            ],
        },
    },
    thresholds: {
        ledger_unexpected_error_rate: ['rate==0'],
        ledger_reconciliation_matched: ['rate==1'],
        'http_req_duration{name:transfer_replay}': ['p(95)<100'],
        'http_req_duration{name:transfer_live}': ['p(95)<4000'], // Can be adjusted to match your single-row local baseline
    },
};

const runTag = `k6-${Date.now()}`;
let seedKey = null;
let seedPayload = null;

export function setup() {
    // Seed one successful request that 20% of iterations will intentionally replay
    const key = `${runTag}-replay-seed`;
    const payload = JSON.stringify({
        sourceAccountId: ALICE_ID,
        destinationAccountId: MERCHANT_ID,
        amount: 10.0,
        currency: 'INR',
        referenceNote: 'k6 idempotency replay target',
    });

    const res = http.post(`${BASE_URL}/api/v1/transfers`, payload, {
        headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': key,
        },
    });
    check(res, { 'setup replay seed posted (201)': (r) => r.status === 201 });
    return { replayKey: key, replayPayload: payload };
}

export default function (data) {
    const roll = Math.random();

    if (roll < 0.2) {
        // 20% — Duplicate Idempotency-Key replay
        const res = http.post(`${BASE_URL}/api/v1/transfers`, data.replayPayload, {
            headers: {
                'Content-Type': 'application/json',
                'Idempotency-Key': data.replayKey,
            },
            tags: { name: 'transfer_replay' },
        });
        const ok = res.status === 200 && res.headers['X-Idempotent-Replay'] === 'true';
        if (ok) transfersReplayed.add(1);
        unexpectedErrors.add(!ok);
        check(res, { 'replay returns 200 + header': () => ok });
    } else if (roll < 0.4) {
        // 20% — Intentional overdraft attempt (must return 422, never negative balance)
        const payload = JSON.stringify({
            sourceAccountId: ALICE_ID,
            destinationAccountId: BOB_ID,
            amount: 999999.0,
            currency: 'INR',
            referenceNote: 'k6 overdraft guard',
        });
        const res = http.post(`${BASE_URL}/api/v1/transfers`, payload, {
            headers: {
                'Content-Type': 'application/json',
                'Idempotency-Key': `${runTag}-od-${__VU}-${__ITER}`,
            },
            tags: { name: 'transfer_overdraft' },
        });
        if (res.status === 422) overdraftsBlocked.add(1);
        else if (res.status === 503) lockTimeouts.add(1);
        unexpectedErrors.add(res.status !== 422 && res.status !== 503);
        check(res, { 'overdraft rejected cleanly (422/503)': (r) => r.status === 422 || r.status === 503 });
    } else {
        // 60% — Bidirectional Alice <-> Bob transfers (tests sorted locking under deadlock pressure)
        const aToB = __ITER % 2 === 0;
        const payload = JSON.stringify({
            sourceAccountId: aToB ? ALICE_ID : BOB_ID,
            destinationAccountId: aToB ? BOB_ID : ALICE_ID,
            amount: 10.0,
            currency: 'INR',
            referenceNote: `k6 vu=${__VU} iter=${__ITER}`,
        });
        const res = http.post(`${BASE_URL}/api/v1/transfers`, payload, {
            headers: {
                'Content-Type': 'application/json',
                'Idempotency-Key': `${runTag}-tx-${__VU}-${__ITER}`,
            },
            tags: { name: 'transfer_live' },
        });
        if (res.status === 201) transfersCreated.add(1);
        else if (res.status === 422) overdraftsBlocked.add(1);
        else if (res.status === 503) lockTimeouts.add(1);
        const valid = res.status === 201 || res.status === 422 || res.status === 503;
        unexpectedErrors.add(!valid);
        check(res, { 'live transfer handled cleanly': () => valid });
        if (!valid) {
            console.error(`Unexpected HTTP ${res.status} on live transfer: ${String(res.body).slice(0, 120)}`);
        }
    }

    sleep(0.05);
}

export function teardown() {
    const reconRes = http.post(`${BASE_URL}/api/v1/reconciliation/run`, null, {
        headers: { Accept: 'application/json' },
    });
    let matched = false;
    try {
        const body = reconRes.json();
        matched = reconRes.status === 200 && body.status === 'MATCHED';
        console.log(
            `Reconciliation result: status=${body.status}, drifted=${body.driftedAccounts.length}, unbalanced=${body.unbalancedJournalEntryIds.length}, pendingOutbox=${body.pendingOutboxCount}`
        );
    } catch (e) {
        console.error(`Failed to parse reconciliation response: HTTP ${reconRes.status}`);
    }
    reconMatched.add(matched);
    check(reconRes, { 'post-load reconciliation is MATCHED': () => matched });
}