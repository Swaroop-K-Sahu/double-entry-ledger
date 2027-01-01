import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Play } from 'lucide-react';
import { ledgerApi } from '../lib/api';
import { formatMoney, formatTime, generateKey } from '../lib/format';
import type { AccountSummary } from '../types/ledger';
import { Money, StatusBadge } from './ui/Primitives';

interface ConcurrencyProfilerProps {
    accounts: AccountSummary[];
    onArenaComplete: () => void;
    expanded?: boolean;
}

interface Sample {
    index: number;
    status: number;
    durationMs: number;
    outcome: 'ok' | 'blocked' | 'contention' | 'error';
}

interface RunSummary {
    id: string;
    ranAt: string;
    sourceCode: string;
    destCode: string;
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
    samples: Sample[];
}

const BURST_SIZE = 50;

function percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, idx)];
}

export function ConcurrencyProfiler({
                                        accounts,
                                        onArenaComplete,
                                        expanded = false,
                                    }: ConcurrencyProfilerProps) {
    const [sourceId, setSourceId] = useState('');
    const [destId, setDestId] = useState('');
    const [perAmount, setPerAmount] = useState('500');
    const [running, setRunning] = useState(false);
    const [history, setHistory] = useState<RunSummary[]>([]);
    const [hovered, setHovered] = useState<Sample | null>(null);


    const latest = history[0] ?? null;

    const eligibleSources = accounts.filter((a) => !a.allowNegative);
    const defaultSource =
        eligibleSources.find((a) => a.accountCode === 'USER-ALICE') ?? eligibleSources[0];
    const defaultDest =
        accounts.find((a) => a.accountCode === 'USER-BOB') ??
        accounts.find((a) => a.id !== defaultSource?.id) ??
        accounts[1];
    const activeSourceId = sourceId || defaultSource?.id || '';
    const activeDestId = destId || defaultDest?.id || '';

    async function runBurst() {
        const amt = Number(perAmount);
        if (
            !activeSourceId ||
            !activeDestId ||
            activeSourceId === activeDestId ||
            !Number.isFinite(amt) ||
            amt <= 0
        ) {
            return;
        }

        setRunning(true);
        setHovered(null);

        try {
            const beforeRes = await ledgerApi.getAccounts();
            const beforeAcc = beforeRes.data?.find((a) => a.id === activeSourceId);
            const destAcc = beforeRes.data?.find((a) => a.id === activeDestId);
            const beforeBalance = beforeAcc?.balanceSnapshot ?? 0;
            const currency = beforeAcc?.currency ?? 'INR';
            const runTag = generateKey('load').slice(0, 14);

            const wallStart = performance.now();
            const settled = await Promise.allSettled(
                Array.from({ length: BURST_SIZE }, (_, idx) =>
                    ledgerApi.submitTransfer(`${runTag}-${idx}`, {
                        sourceAccountId: activeSourceId,
                        destinationAccountId: activeDestId,
                        amount: amt,
                        currency,
                        referenceNote: `Concurrency burst #${idx + 1}`,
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
            const samples: Sample[] = [];

            settled.forEach((item, idx) => {
                if (item.status === 'rejected') {
                    otherErrors++;
                    samples.push({ index: idx + 1, status: 0, durationMs: 0, outcome: 'error' });
                    return;
                }
                const res = item.value;
                latencies.push(res.durationMs);
                let outcome: Sample['outcome'] = 'error';
                if (res.ok) {
                    outcome = 'ok';
                    if (res.replayedHeader) replayed++;
                    else succeeded++;
                } else if (res.status === 422) {
                    outcome = 'blocked';
                    insufficientFunds422++;
                } else if (res.status === 409) {
                    outcome = 'contention';
                    conflicts409++;
                } else if (res.status === 503) {
                    outcome = 'contention';
                    lockTimeout503++;
                } else {
                    otherErrors++;
                }
                samples.push({
                    index: idx + 1,
                    status: res.status,
                    durationMs: res.durationMs,
                    outcome,
                });
            });

            const sorted = [...latencies].sort((a, b) => a - b);

            const [afterRes, reconRes] = await Promise.all([
                ledgerApi.getAccounts(),
                ledgerApi.runReconciliation(),
            ]);
            const afterBalance =
                afterRes.data?.find((a) => a.id === activeSourceId)?.balanceSnapshot ?? 0;

            const runSummary: RunSummary = {
                id: runTag,
                ranAt: new Date().toISOString(),
                sourceCode: beforeAcc?.accountCode ?? 'SOURCE',
                destCode: destAcc?.accountCode ?? 'DEST',
                totalRequests: BURST_SIZE,
                perAmount: amt,
                succeeded,
                replayed,
                insufficientFunds422,
                conflicts409,
                lockTimeout503,
                otherErrors,
                wallTimeMs,
                minMs: sorted[0] ?? 0,
                p50Ms: percentile(sorted, 50),
                p95Ms: percentile(sorted, 95),
                maxMs: sorted[sorted.length - 1] ?? 0,
                beforeBalance,
                afterBalance,
                reconciliationStatus: reconRes.data?.status ?? 'UNKNOWN',
                samples,
            };

            setHistory((prev) => [runSummary, ...prev].slice(0, 8));
            onArenaComplete();
        } finally {
            setRunning(false);
        }
    }

    const expectedDebited = latest ? latest.succeeded * latest.perAmount : 0;
    const actualDebited = latest ? latest.beforeBalance - latest.afterBalance : 0;
    const invariantHolds =
        latest !== null &&
        Math.abs(expectedDebited - actualDebited) < 0.0001 &&
        latest.afterBalance >= 0 &&
        latest.reconciliationStatus === 'MATCHED';

    const chartMaxMs = latest ? Math.max(latest.maxMs, 20) : 100;

    return (
        <div className="space-y-4">
            <div className="rounded-lg border border-line bg-surface">
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                    <div>
                        <h2 className="text-sm font-semibold text-ink">Hot-Account Concurrency Test</h2>
                        <p className="text-[11px] text-ink-faint">
                            Fires {BURST_SIZE} parallel requests against one row using sorted{' '}
                            <code className="font-mono text-ink-muted">FOR UPDATE</code> locks.
                        </p>
                    </div>
                    <StatusBadge tone="neutral">{BURST_SIZE}× parallel</StatusBadge>
                </div>

                <div className="space-y-4 p-4">
                    <div className={`grid grid-cols-1 gap-3 ${expanded ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
                        <label className="block space-y-1">
                            <span className="text-[11px] font-medium text-ink-muted">Hot source</span>
                            <select
                                value={activeSourceId}
                                onChange={(e) => setSourceId(e.target.value)}
                                className="w-full rounded border border-line bg-surface px-2.5 py-2 text-xs text-ink focus:border-ink focus:outline-none"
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

                        <label className="block space-y-1">
                            <span className="text-[11px] font-medium text-ink-muted">Destination</span>
                            <select
                                value={activeDestId}
                                onChange={(e) => setDestId(e.target.value)}
                                className="w-full rounded border border-line bg-surface px-2.5 py-2 text-xs text-ink focus:border-ink focus:outline-none"
                            >
                                {accounts.map((a) => (
                                    <option key={a.id} value={a.id}>
                                        {a.accountCode}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <label className="block space-y-1">
                            <span className="text-[11px] font-medium text-ink-muted">Amount each (₹)</span>
                            <input
                                type="number"
                                min="1"
                                step="1"
                                value={perAmount}
                                onChange={(e) => setPerAmount(e.target.value)}
                                className="w-full rounded border border-line bg-surface px-2.5 py-2 font-mono text-xs tabular-money text-ink focus:border-ink focus:outline-none"
                            />
                        </label>

                        {expanded && (
                            <div className="flex items-end">
                                <button
                                    type="button"
                                    onClick={runBurst}
                                    disabled={running || !activeSourceId || activeSourceId === activeDestId}
                                    className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded bg-ink px-4 py-2 text-xs font-medium text-white transition hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                    {running ? (
                                        <>
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            Executing…
                                        </>
                                    ) : (
                                        <>
                                            <Play className="h-3.5 w-3.5" />
                                            Run {BURST_SIZE}× burst
                                        </>
                                    )}
                                </button>
                            </div>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1.5">
                            {[
                                { label: 'Overdraft race · ₹500', amount: '500' },
                                { label: 'Micro-burst · ₹10', amount: '10' },
                                { label: 'Heavy drain · ₹1,000', amount: '1000' },
                            ].map((preset) => (
                                <button
                                    key={preset.label}
                                    type="button"
                                    onClick={() => setPerAmount(preset.amount)}
                                    className={`cursor-pointer rounded border px-2 py-0.5 font-mono text-[10px] transition ${
                                        perAmount === preset.amount
                                            ? 'border-ink bg-ink text-white'
                                            : 'border-line bg-subtle text-ink-muted hover:text-ink'
                                    }`}
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>

                        {!expanded && (
                            <button
                                type="button"
                                onClick={runBurst}
                                disabled={running || !sourceId || sourceId === destId}
                                className="inline-flex cursor-pointer items-center gap-2 rounded bg-ink px-3.5 py-2 text-xs font-medium text-white transition hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                {running ? (
                                    <>
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        Executing…
                                    </>
                                ) : (
                                    <>
                                        <Play className="h-3.5 w-3.5" />
                                        Run {BURST_SIZE}× ₹{perAmount} burst
                                    </>
                                )}
                            </button>
                        )}
                    </div>

                    {!latest ? (
                        <div className="rounded-md border border-dashed border-line bg-subtle px-4 py-8 text-center text-xs text-ink-faint">
                            No burst executed yet. Run a {BURST_SIZE}-request burst to plot individual latencies
                            and verify zero lost updates.
                        </div>
                    ) : (
                        <div className="space-y-3 border-t border-line pt-4">
                            {/* Outcome counts */}
                            <div className="grid grid-cols-2 divide-y divide-line overflow-hidden rounded-md border border-line sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                                <div className="bg-subtle px-3 py-2">
                                    <div className="font-mono text-lg font-semibold tabular-money text-emerald-800">
                                        {latest.succeeded}
                                    </div>
                                    <div className="text-[10px] uppercase tracking-wider text-ink-faint">
                                        201 Created
                                    </div>
                                </div>
                                <div className="bg-subtle px-3 py-2">
                                    <div className="font-mono text-lg font-semibold tabular-money text-amber-800">
                                        {latest.insufficientFunds422}
                                    </div>
                                    <div className="text-[10px] uppercase tracking-wider text-ink-faint">
                                        422 Blocked
                                    </div>
                                </div>
                                <div className="bg-subtle px-3 py-2">
                                    <div className="font-mono text-lg font-semibold tabular-money text-ink">
                                        {latest.lockTimeout503 + latest.conflicts409}
                                    </div>
                                    <div className="text-[10px] uppercase tracking-wider text-ink-faint">
                                        503 / 409
                                    </div>
                                </div>
                                <div className="bg-subtle px-3 py-2">
                                    <div
                                        className={`font-mono text-lg font-semibold tabular-money ${
                                            latest.otherErrors > 0 ? 'text-rose-700' : 'text-ink-muted'
                                        }`}
                                    >
                                        {latest.otherErrors}
                                    </div>
                                    <div className="text-[10px] uppercase tracking-wider text-ink-faint">
                                        Errors
                                    </div>
                                </div>
                            </div>

                            {/* Per-request SVG Latency Strip */}
                            <div className="rounded-md border border-line bg-subtle p-3">
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-ink">
                    Request Latency Profile (requests #1–#{latest.totalRequests})
                  </span>
                                    <div className="flex items-center gap-3 font-mono text-[10px] text-ink-muted">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm bg-emerald-700" /> 201
                    </span>
                                        <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm bg-amber-600" /> 422
                    </span>
                                        <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm bg-blue-700" /> 503/409
                    </span>
                                        <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm bg-rose-700" /> err
                    </span>
                                    </div>
                                </div>

                                <svg
                                    viewBox="0 0 500 110"
                                    className="h-28 w-full overflow-visible"
                                    role="img"
                                    aria-label="Per-request latency bar distribution"
                                >
                                    {/* p50 & p95 guide lines */}
                                    <line
                                        x1="0"
                                        x2="500"
                                        y1={100 - (latest.p50Ms / chartMaxMs) * 86}
                                        y2={100 - (latest.p50Ms / chartMaxMs) * 86}
                                        stroke="#cfcfc6"
                                        strokeDasharray="3 3"
                                        strokeWidth="1"
                                    />
                                    <line
                                        x1="0"
                                        x2="500"
                                        y1={100 - (latest.p95Ms / chartMaxMs) * 86}
                                        y2={100 - (latest.p95Ms / chartMaxMs) * 86}
                                        stroke="#8c8c82"
                                        strokeDasharray="3 3"
                                        strokeWidth="1"
                                    />

                                    {latest.samples.map((s, idx) => {
                                        const barH = Math.max(4, (s.durationMs / chartMaxMs) * 86);
                                        const x = idx * 10 + 1.5;
                                        const y = 100 - barH;
                                        const fill =
                                            s.outcome === 'ok'
                                                ? '#047857'
                                                : s.outcome === 'blocked'
                                                    ? '#d97706'
                                                    : s.outcome === 'contention'
                                                        ? '#1d4ed8'
                                                        : '#be123c';
                                        const isActive = hovered?.index === s.index;
                                        return (
                                            <rect
                                                key={s.index}
                                                x={x}
                                                y={y}
                                                width={7}
                                                height={barH}
                                                rx={1}
                                                fill={fill}
                                                opacity={hovered && !isActive ? 0.35 : 0.92}
                                                className="cursor-pointer transition-opacity"
                                                onMouseEnter={() => setHovered(s)}
                                                onMouseLeave={() => setHovered(null)}
                                            />
                                        );
                                    })}

                                    <line x1="0" x2="500" y1="100" y2="100" stroke="#cfcfc6" strokeWidth="1" />
                                </svg>

                                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-ink-muted">
                  <span>
                    {hovered
                        ? `Req #${hovered.index} · HTTP ${hovered.status} · ${hovered.durationMs} ms`
                        : `Wall ${latest.wallTimeMs} ms · min ${latest.minMs} ms · p50 ${latest.p50Ms} ms · p95 ${latest.p95Ms} ms · max ${latest.maxMs} ms`}
                  </span>
                                    {latest.replayed > 0 && <span>replayed={latest.replayed}</span>}
                                </div>
                            </div>

                            {/* Invariant proof */}
                            <div
                                className={`rounded-md border px-3 py-2.5 text-xs ${
                                    invariantHolds
                                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                                        : 'border-rose-200 bg-rose-50/70 text-rose-900'
                                }`}
                            >
                                <div className="flex items-center gap-2 font-medium">
                                    {invariantHolds ? (
                                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                                    ) : (
                                        <AlertTriangle className="h-4 w-4 shrink-0" />
                                    )}
                                    <span>
                    {invariantHolds
                        ? 'Invariant verified — no lost updates, non-negative balance, audit matched.'
                        : 'Check account balance and reconciliation details.'}
                  </span>
                                </div>
                                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] opacity-85">
                  <span>
                    Before: <Money amount={latest.beforeBalance} />
                  </span>
                                    <span>
                    After: <Money amount={latest.afterBalance} />
                  </span>
                                    <span>
                    Actual: <Money amount={actualDebited} />
                  </span>
                                    <span>
                    Expected: <Money amount={expectedDebited} />
                  </span>
                                    <span>Audit: {latest.reconciliationStatus}</span>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Run comparison history (shown on full Load Test view) */}
            {expanded && history.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-line bg-surface">
                    <div className="border-b border-line px-4 py-2.5">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                            Session Run History
                        </h3>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left font-mono text-[11px]">
                            <thead>
                            <tr className="border-b border-line bg-subtle text-[10px] uppercase tracking-wider text-ink-faint">
                                <th className="px-4 py-2">Time</th>
                                <th className="px-4 py-2">Route</th>
                                <th className="px-4 py-2 text-right">Amt</th>
                                <th className="px-4 py-2 text-right">201 / 422 / Err</th>
                                <th className="px-4 py-2 text-right">Wall</th>
                                <th className="px-4 py-2 text-right">p50 / p95</th>
                                <th className="px-4 py-2 text-right">Audit</th>
                            </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                            {history.map((run) => (
                                <tr key={run.id} className="hover:bg-subtle">
                                    <td className="px-4 py-2 text-ink-muted">{formatTime(run.ranAt)}</td>
                                    <td className="px-4 py-2 text-ink">
                                        {run.sourceCode} → {run.destCode}
                                    </td>
                                    <td className="px-4 py-2 text-right">{formatMoney(run.perAmount)}</td>
                                    <td className="px-4 py-2 text-right">
                                        <span className="text-emerald-800">{run.succeeded}</span>
                                        {' / '}
                                        <span className="text-amber-800">{run.insufficientFunds422}</span>
                                        {' / '}
                                        <span className={run.otherErrors > 0 ? 'text-rose-700' : 'text-ink-faint'}>
                        {run.otherErrors}
                      </span>
                                    </td>
                                    <td className="px-4 py-2 text-right">{run.wallTimeMs} ms</td>
                                    <td className="px-4 py-2 text-right">
                                        {run.p50Ms} / {run.p95Ms} ms
                                    </td>
                                    <td className="px-4 py-2 text-right">
                                        <StatusBadge tone={run.reconciliationStatus === 'MATCHED' ? 'ok' : 'bad'}>
                                            {run.reconciliationStatus}
                                        </StatusBadge>
                                    </td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}