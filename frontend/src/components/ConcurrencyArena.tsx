import { useEffect, useState } from 'react';
import { CheckCircle2, Flame, Loader2 } from 'lucide-react';
import { ledgerApi } from '../lib/api';
import { formatMoney, generateKey } from '../lib/format';
import type { AccountSummary } from '../types/ledger';

interface ConcurrencyArenaProps {
    accounts: AccountSummary[];
    onArenaComplete: () => void;
}

interface ArenaSummary {
    totalRequests: number;
    perAmount: number;
    succeeded: number;
    replayed: number;
    insufficientFunds422: number;
    conflicts409: number;
    lockTimeout503: number;
    otherErrors: number;
    wallTimeMs: number;
    minMs: number;
    p50Ms: number;
    p95Ms: number;
    maxMs: number;
    beforeBalance: number;
    afterBalance: number;
    reconciliationStatus: string;
}

const BURST_SIZE = 50;

function percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, idx)];
}

export function ConcurrencyArena({ accounts, onArenaComplete }: ConcurrencyArenaProps) {
    const [sourceId, setSourceId] = useState('');
    const [destId, setDestId] = useState('');
    const [perAmount, setPerAmount] = useState('500');
    const [running, setRunning] = useState(false);
    const [summary, setSummary] = useState<ArenaSummary | null>(null);

    useEffect(() => {
        if (accounts.length >= 2 && !sourceId && !destId) {
            const alice = accounts.find((a) => a.accountCode === 'USER-ALICE') ?? accounts[0];
            const bob = accounts.find((a) => a.accountCode === 'USER-BOB') ?? accounts[1];
            setSourceId(alice.id);
            setDestId(bob.id);
        }
    }, [accounts, sourceId, destId]);

    async function runBurst() {
        const amt = Number(perAmount);
        if (!sourceId || !destId || sourceId === destId || !Number.isFinite(amt) || amt <= 0) {
            return;
        }

        setRunning(true);
        setSummary(null);

        const beforeRes = await ledgerApi.getAccounts();
        const beforeAcc = beforeRes.data?.find((a) => a.id === sourceId);
        const beforeBalance = beforeAcc?.balanceSnapshot ?? 0;
        const currency = beforeAcc?.currency ?? 'INR';
        const runTag = generateKey('arena').slice(0, 14);

        const wallStart = performance.now();
        const settled = await Promise.allSettled(
            Array.from({ length: BURST_SIZE }, (_, idx) =>
                ledgerApi.submitTransfer(`${runTag}-${idx}`, {
                    sourceAccountId: sourceId,
                    destinationAccountId: destId,
                    amount: amt,
                    currency,
                    referenceNote: `Hot-account burst #${idx + 1}`,
                }),
            ),
        );
        const wallTimeMs = Math.round(performance.now() - wallStart);

        let succeeded = 0;
        let replayed = 0;
        let insufficientFunds422 = 0;
        let conflicts409 = 0;
        let lockTimeout503 = 0;
        let otherErrors = 0;
        const latencies: number[] = [];

        for (const item of settled) {
            if (item.status === 'rejected') {
                otherErrors++;
                continue;
            }
            const res = item.value;
            latencies.push(res.durationMs);
            if (res.ok) {
                if (res.replayedHeader) replayed++;
                else succeeded++;
            } else if (res.status === 422) {
                insufficientFunds422++;
            } else if (res.status === 409) {
                conflicts409++;
            } else if (res.status === 503) {
                lockTimeout503++;
            } else {
                otherErrors++;
            }
        }

        latencies.sort((a, b) => a - b);

        const [afterRes, reconRes] = await Promise.all([
            ledgerApi.getAccounts(),
            ledgerApi.runReconciliation(),
        ]);
        const afterBalance = afterRes.data?.find((a) => a.id === sourceId)?.balanceSnapshot ?? 0;

        setSummary({
            totalRequests: BURST_SIZE,
            perAmount: amt,
            succeeded,
            replayed,
            insufficientFunds422,
            conflicts409,
            lockTimeout503,
            otherErrors,
            wallTimeMs,
            minMs: latencies[0] ?? 0,
            p50Ms: percentile(latencies, 50),
            p95Ms: percentile(latencies, 95),
            maxMs: latencies[latencies.length - 1] ?? 0,
            beforeBalance,
            afterBalance,
            reconciliationStatus: reconRes.data?.status ?? 'UNKNOWN',
        });

        setRunning(false);
        onArenaComplete();
    }

    const expectedDebited = summary ? summary.succeeded * summary.perAmount : 0;
    const actualDebited = summary ? summary.beforeBalance - summary.afterBalance : 0;
    const invariantHolds =
        summary !== null &&
        Math.abs(expectedDebited - actualDebited) < 0.0001 &&
        summary.afterBalance >= 0 &&
        summary.reconciliationStatus === 'MATCHED';

    return (
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="mb-4">
                <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                    <Flame className="h-4 w-4 text-amber-400" />
                    50-Concurrent Hot-Account Arena
                </h2>
                <p className="text-xs text-slate-400">
                    Fires {BURST_SIZE} simultaneous transfers against the same account via sorted{' '}
                    <code className="font-mono text-slate-300">FOR UPDATE</code> locks. Try ₹500 on a ₹10,000 balance.
                </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="space-y-1">
                    <span className="text-xs text-slate-400">Hot Source</span>
                    <select
                        value={sourceId}
                        onChange={(e) => setSourceId(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
                    >
                        {accounts
                            .filter((a) => !a.allowNegative)
                            .map((a) => (
                                <option key={a.id} value={a.id}>
                                    {a.accountCode}
                                </option>
                            ))}
                    </select>
                </label>

                <label className="space-y-1">
                    <span className="text-xs text-slate-400">Destination</span>
                    <select
                        value={destId}
                        onChange={(e) => setDestId(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
                    >
                        {accounts.map((a) => (
                            <option key={a.id} value={a.id}>
                                {a.accountCode}
                            </option>
                        ))}
                    </select>
                </label>

                <label className="space-y-1">
                    <span className="text-xs text-slate-400">Each Transfer (₹)</span>
                    <input
                        type="number"
                        min="1"
                        step="1"
                        value={perAmount}
                        onChange={(e) => setPerAmount(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
                    />
                </label>
            </div>

            <button
                type="button"
                onClick={runBurst}
                disabled={running || sourceId === destId || !sourceId}
                className="mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
                {running ? (
                    <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Firing {BURST_SIZE} Concurrent Transfers…
                    </>
                ) : (
                    <>
                        <Flame className="h-4 w-4" />
                        Fire {BURST_SIZE} Concurrent ₹{perAmount} Transfers
                    </>
                )}
            </button>

            {summary && (
                <div className="mt-4 space-y-3">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <StatBox label="201 Created" value={summary.succeeded} tone="emerald" />
                        <StatBox label="422 Blocked" value={summary.insufficientFunds422} tone="amber" />
                        <StatBox label="503 / 409" value={summary.lockTimeout503 + summary.conflicts409} tone="slate" />
                        <StatBox label="Other Errors" value={summary.otherErrors} tone={summary.otherErrors > 0 ? 'rose' : 'slate'} />
                    </div>

                    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                            className="bg-emerald-500 transition-all"
                            style={{ width: `${(summary.succeeded / summary.totalRequests) * 100}%` }}
                        />
                        <div
                            className="bg-amber-500 transition-all"
                            style={{ width: `${(summary.insufficientFunds422 / summary.totalRequests) * 100}%` }}
                        />
                        <div
                            className="bg-rose-500 transition-all"
                            style={{
                                width: `${((summary.otherErrors + summary.lockTimeout503 + summary.conflicts409) / summary.totalRequests) * 100}%`,
                            }}
                        />
                    </div>

                    <div className="grid grid-cols-4 gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-center font-mono text-[11px]">
                        <div>
                            <p className="text-slate-400">Wall</p>
                            <p className="text-slate-100">{summary.wallTimeMs} ms</p>
                        </div>
                        <div>
                            <p className="text-slate-400">p50</p>
                            <p className="text-slate-100">{summary.p50Ms} ms</p>
                        </div>
                        <div>
                            <p className="text-slate-400">p95</p>
                            <p className="text-slate-100">{summary.p95Ms} ms</p>
                        </div>
                        <div>
                            <p className="text-slate-400">Max</p>
                            <p className="text-slate-100">{summary.maxMs} ms</p>
                        </div>
                    </div>

                    <div
                        className={`rounded-lg border p-3 text-xs ${
                            invariantHolds
                                ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                                : 'border-rose-500/40 bg-rose-950/30 text-rose-200'
                        }`}
                    >
                        <div className="flex items-center gap-2 font-semibold">
                            <CheckCircle2 className="h-4 w-4" />
                            {invariantHolds
                                ? 'Concurrency Invariant PASSED — Zero lost updates, non-negative balance'
                                : 'Check balances and reconciliation report'}
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-slate-300">
                            Before: {formatMoney(summary.beforeBalance)} → After: {formatMoney(summary.afterBalance)} •
                            Actual Debited: {formatMoney(actualDebited)} • Expected: {formatMoney(expectedDebited)} •
                            Audit: {summary.reconciliationStatus}
                        </p>
                    </div>
                </div>
            )}
        </section>
    );
}

function StatBox({
                     label,
                     value,
                     tone,
                 }: {
    label: string;
    value: number;
    tone: 'emerald' | 'amber' | 'rose' | 'slate';
}) {
    const styles = {
        emerald: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10',
        amber: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
        rose: 'text-rose-300 border-rose-500/30 bg-rose-500/10',
        slate: 'text-slate-300 border-slate-700 bg-slate-800/60',
    }[tone];

    return (
        <div className={`rounded-lg border px-2.5 py-2 text-center ${styles}`}>
            <p className="font-mono text-lg font-semibold tabular-nums">{value}</p>
            <p className="text-[10px] uppercase tracking-wide opacity-80">{label}</p>
        </div>
    );
}