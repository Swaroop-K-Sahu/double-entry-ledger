import { useEffect, useMemo, useState } from 'react';
import {
    AlertTriangle,
    CheckCircle2,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    RefreshCw,
    Trash2,
} from 'lucide-react';
import type { StreamStatus } from '../hooks/useLedgerStream';
import { ledgerApi } from '../lib/api';
import { formatDateTime, formatTime, shortId } from '../lib/format';
import type {
    AccountSummary,
    LiveLedgerEvent,
    PagedLedgerResponse,
    ReconciliationReport,
} from '../types/ledger';
import { CopyButton, Money, SlideOver, StatusBadge } from './ui/Primitives';

/* ---------------------- Live Kafka -> SSE Inspector ---------------------- */

export function EventStreamDock({
                                    open,
                                    onClose,
                                    status,
                                    events,
                                    onClear,
                                }: {
    open: boolean;
    onClose: () => void;
    status: StreamStatus;
    events: LiveLedgerEvent[];
    onClear: () => void;
}) {
    const [typeFilter, setTypeFilter] = useState<'ALL' | 'TRANSFER_POSTED' | 'TRANSFER_REVERSED'>(
        'ALL',
    );
    const [expandedId, setExpandedId] = useState<string | null>(null);

    const visible = useMemo(
        () => (typeFilter === 'ALL' ? events : events.filter((e) => e.eventType === typeFilter)),
        [events, typeFilter],
    );

    return (
        <SlideOver
            open={open}
            onClose={onClose}
            title="Live Event Stream"
            subtitle="GET /api/v1/stream/events · Kafka → SSE"
            widthClass="max-w-md"
        >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <StatusBadge
                    dot
                    tone={
                        status === 'connected' ? 'ok' : status === 'reconnecting' ? 'warn' : 'neutral'
                    }
                >
                    {status}
                </StatusBadge>

                <button
                    type="button"
                    onClick={onClear}
                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-muted hover:bg-rail hover:text-ink"
                >
                    <Trash2 className="h-3 w-3" />
                    Clear
                </button>
            </div>

            <div className="mb-3 inline-flex rounded border border-line bg-subtle p-0.5 text-[10.5px]">
                {(
                    [
                        ['ALL', 'All'],
                        ['TRANSFER_POSTED', 'Posted'],
                        ['TRANSFER_REVERSED', 'Reversed'],
                    ] as const
                ).map(([val, label]) => (
                    <button
                        key={val}
                        type="button"
                        onClick={() => setTypeFilter(val)}
                        className={`cursor-pointer rounded-sm px-2.5 py-1 font-medium transition ${
                            typeFilter === val
                                ? 'bg-surface text-ink shadow-xs'
                                : 'text-ink-muted hover:text-ink'
                        }`}
                    >
                        {label}
                    </button>
                ))}
            </div>

            <div className="space-y-2">
                {visible.map((ev) => {
                    const isExpanded = expandedId === ev.eventId;
                    return (
                        <div key={ev.eventId} className="rounded-md border border-line bg-subtle">
                            <button
                                type="button"
                                onClick={() => setExpandedId(isExpanded ? null : ev.eventId)}
                                className="flex w-full cursor-pointer items-start justify-between gap-2 px-3 py-2.5 text-left"
                            >
                                <div className="min-w-0 space-y-1">
                                    <div className="flex items-center gap-2">
                                        <StatusBadge
                                            tone={ev.eventType === 'TRANSFER_REVERSED' ? 'purple' : 'ok'}
                                        >
                                            {ev.eventType === 'TRANSFER_REVERSED' ? 'REVERSED' : 'POSTED'}
                                        </StatusBadge>
                                        <span className="font-mono text-[10px] text-ink-faint">
                      p{ev.partition}:#{ev.offset}
                    </span>
                                    </div>
                                    <div className="text-sm font-semibold text-ink">
                                        <Money amount={ev.amount} currency={ev.currency} />
                                    </div>
                                    {ev.note && (
                                        <p className="truncate text-[11px] text-ink-muted">{ev.note}</p>
                                    )}
                                </div>

                                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-mono text-[10px] text-ink-faint">
                    {formatTime(ev.occurredAt)}
                  </span>
                                    {isExpanded ? (
                                        <ChevronDown className="h-3.5 w-3.5 text-ink-faint" />
                                    ) : (
                                        <ChevronRight className="h-3.5 w-3.5 text-ink-faint" />
                                    )}
                                </div>
                            </button>

                            {isExpanded && (
                                <div className="border-t border-line bg-surface p-2.5">
                  <pre className="max-h-48 overflow-auto font-mono text-[10.5px] leading-relaxed text-ink">
                    {JSON.stringify(ev, null, 2)}
                  </pre>
                                </div>
                            )}
                        </div>
                    );
                })}

                {visible.length === 0 && (
                    <div className="rounded-md border border-dashed border-line p-8 text-center text-xs text-ink-faint">
                        Waiting for events from PostgreSQL outbox → Kafka 4.4 → SSE. Post a transfer or run a
                        concurrency burst to observe real-time delivery.
                    </div>
                )}
            </div>
        </SlideOver>
    );
}

/* ---------------------- Reconciliation Report Drawer ---------------------- */

export function ReconciliationDrawer({
                                         open,
                                         onClose,
                                         report,
                                         running,
                                         onRunNow,
                                     }: {
    open: boolean;
    onClose: () => void;
    report: ReconciliationReport | null;
    running: boolean;
    onRunNow: () => void;
}) {
    const matched = report?.status === 'MATCHED';

    return (
        <SlideOver
            open={open}
            onClose={onClose}
            title="Reconciliation Audit Report"
            subtitle="POST /api/v1/reconciliation/run"
            widthClass="max-w-xl"
        >
            <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-subtle p-3.5">
                    <div className="flex items-center gap-2.5">
                        {report === null ? (
                            <StatusBadge tone="neutral">Not run</StatusBadge>
                        ) : matched ? (
                            <>
                                <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                                <div>
                                    <p className="text-sm font-semibold text-emerald-900">MATCHED</p>
                                    <p className="font-mono text-[11px] text-ink-muted">
                                        Checked {formatDateTime(report.checkedAt)}
                                    </p>
                                </div>
                            </>
                        ) : (
                            <>
                                <AlertTriangle className="h-5 w-5 text-rose-700" />
                                <div>
                                    <p className="text-sm font-semibold text-rose-900">DRIFT DETECTED</p>
                                    <p className="font-mono text-[11px] text-ink-muted">
                                        Checked {formatDateTime(report.checkedAt)}
                                    </p>
                                </div>
                            </>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={onRunNow}
                        disabled={running}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded bg-ink px-3 py-1.5 text-xs font-medium text-white transition hover:bg-ink/90 disabled:opacity-50"
                    >
                        <RefreshCw className={`h-3.5 w-3.5 ${running ? 'animate-spin' : ''}`} />
                        {running ? 'Auditing…' : 'Run audit now'}
                    </button>
                </div>

                {report && (
                    <>
                        <div>
                            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                                Global Zero-Sum Check by Currency
                            </h3>
                            <div className="overflow-hidden rounded-md border border-line">
                                <table className="w-full font-mono text-[11px]">
                                    <thead>
                                    <tr className="border-b border-line bg-subtle text-[9.5px] uppercase tracking-wider text-ink-faint">
                                        <th className="px-3 py-2 text-left">CCY</th>
                                        <th className="px-3 py-2 text-right">Total Debits</th>
                                        <th className="px-3 py-2 text-right">Total Credits</th>
                                        <th className="px-3 py-2 text-right">Delta</th>
                                    </tr>
                                    </thead>
                                    <tbody className="divide-y divide-line">
                                    {report.currencyChecks.map((c) => (
                                        <tr key={c.currency}>
                                            <td className="px-3 py-2 font-medium text-ink">{c.currency}</td>
                                            <td className="px-3 py-2 text-right">
                                                <Money amount={c.totalDebits} currency={c.currency} />
                                            </td>
                                            <td className="px-3 py-2 text-right">
                                                <Money amount={c.totalCredits} currency={c.currency} />
                                            </td>
                                            <td className="px-3 py-2 text-right">
                                                <StatusBadge tone={c.balanced ? 'ok' : 'bad'}>
                                                    {c.netDelta.toFixed(4)}
                                                </StatusBadge>
                                            </td>
                                        </tr>
                                    ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <div className="grid grid-cols-3 divide-x divide-line overflow-hidden rounded-md border border-line bg-subtle text-center">
                            <div className="px-3 py-2.5">
                                <div className="font-mono text-base font-semibold text-ink">
                                    {report.totalAccountsChecked}
                                </div>
                                <div className="text-[10px] uppercase tracking-wider text-ink-faint">
                                    Accounts
                                </div>
                            </div>
                            <div className="px-3 py-2.5">
                                <div
                                    className={`font-mono text-base font-semibold ${
                                        report.unbalancedJournalEntryIds.length > 0 ? 'text-rose-700' : 'text-ink'
                                    }`}
                                >
                                    {report.unbalancedJournalEntryIds.length}
                                </div>
                                <div className="text-[10px] uppercase tracking-wider text-ink-faint">
                                    Unbalanced
                                </div>
                            </div>
                            <div className="px-3 py-2.5">
                                <div
                                    className={`font-mono text-base font-semibold ${
                                        report.driftedAccounts.length > 0 ? 'text-rose-700' : 'text-ink'
                                    }`}
                                >
                                    {report.driftedAccounts.length}
                                </div>
                                <div className="text-[10px] uppercase tracking-wider text-ink-faint">Drifted</div>
                            </div>
                        </div>

                        {report.driftedAccounts.length > 0 && (
                            <div>
                                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-rose-800">
                                    Snapshot vs Derived Drift
                                </h3>
                                <div className="overflow-hidden rounded-md border border-rose-200">
                                    <table className="w-full font-mono text-[11px]">
                                        <thead>
                                        <tr className="border-b border-rose-200 bg-rose-50 text-[9.5px] uppercase tracking-wider text-rose-900">
                                            <th className="px-3 py-2 text-left">Account</th>
                                            <th className="px-3 py-2 text-right">Snapshot</th>
                                            <th className="px-3 py-2 text-right">Derived</th>
                                            <th className="px-3 py-2 text-right">Drift</th>
                                        </tr>
                                        </thead>
                                        <tbody className="divide-y divide-rose-100 bg-surface">
                                        {report.driftedAccounts.map((a) => (
                                            <tr key={a.accountId}>
                                                <td className="px-3 py-2 font-medium text-ink">{a.accountCode}</td>
                                                <td className="px-3 py-2 text-right">
                                                    <Money amount={a.balanceSnapshot} currency={a.currency} />
                                                </td>
                                                <td className="px-3 py-2 text-right">
                                                    <Money amount={a.derivedBalance} currency={a.currency} />
                                                </td>
                                                <td className="px-3 py-2 text-right font-semibold text-rose-700">
                                                    {a.drift.toFixed(4)}
                                                </td>
                                            </tr>
                                        ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}

                        {report.unbalancedJournalEntryIds.length > 0 && (
                            <div>
                                <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-rose-800">
                                    Unbalanced Journal Entries
                                </h3>
                                <ul className="space-y-1 font-mono text-[11px]">
                                    {report.unbalancedJournalEntryIds.map((id) => (
                                        <li key={id} className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1">
                                            {id}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </>
                )}
            </div>
        </SlideOver>
    );
}

/* ---------------------- Account Statement Drawer ---------------------- */

export function AccountStatementDrawer({
                                           account,
                                           onClose,
                                       }: {
    account: AccountSummary | null;
    onClose: () => void;
}) {
    const [page, setPage] = useState(0);
    const [data, setData] = useState<PagedLedgerResponse | null>(null);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        setPage(0);
        setData(null);
    }, [account?.id]);

    useEffect(() => {
        if (!account) return;
        let cancelled = false;
        setLoading(true);
        ledgerApi.getAccountLedger(account.id, page, 15).then((res) => {
            if (!cancelled && res.ok && res.data) {
                setData(res.data);
            }
            if (!cancelled) setLoading(false);
        });
        return () => {
            cancelled = true;
        };
    }, [account, page]);

    return (
        <SlideOver
            open={account !== null}
            onClose={onClose}
            title={account ? account.accountCode : ''}
            subtitle={account ? `${account.ownerName} · ${account.accountType}` : ''}
            widthClass="max-w-xl"
        >
            {account && (
                <div className="space-y-4">
                    <div className="grid grid-cols-3 divide-x divide-line overflow-hidden rounded-md border border-line bg-subtle">
                        <div className="px-3 py-2.5">
                            <div className="text-[10px] uppercase tracking-wider text-ink-faint">Snapshot</div>
                            <div className="mt-1 text-sm font-semibold text-ink">
                                <Money amount={account.balanceSnapshot} currency={account.currency} />
                            </div>
                        </div>
                        <div className="px-3 py-2.5">
                            <div className="text-[10px] uppercase tracking-wider text-ink-faint">Derived</div>
                            <div className="mt-1 text-sm font-semibold text-ink">
                                <Money amount={account.derivedBalance} currency={account.currency} />
                            </div>
                        </div>
                        <div className="px-3 py-2.5">
                            <div className="text-[10px] uppercase tracking-wider text-ink-faint">Drift</div>
                            <div
                                className={`mt-1 font-mono text-sm font-semibold ${
                                    Math.abs(account.drift) > 0.00001 ? 'text-rose-700' : 'text-emerald-800'
                                }`}
                            >
                                {account.drift.toFixed(4)}
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-ink-faint">
            <span className="inline-flex items-center gap-1 font-mono">
              UUID: {shortId(account.id)}
                <CopyButton value={account.id} />
            </span>
                        <span>{data ? `${data.totalElements} posted lines` : ''}</span>
                    </div>

                    <div className="overflow-hidden rounded-md border border-line">
                        <table className="w-full font-mono text-[11px]">
                            <thead>
                            <tr className="border-b border-line bg-subtle text-[9.5px] uppercase tracking-wider text-ink-faint">
                                <th className="px-3 py-2 text-left">Timestamp</th>
                                <th className="px-3 py-2 text-left">Entry</th>
                                <th className="px-3 py-2 text-left">Dir</th>
                                <th className="px-3 py-2 text-right">Amount</th>
                            </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                            {loading && !data ? (
                                <tr>
                                    <td colSpan={4} className="px-3 py-8 text-center text-ink-faint">
                                        Loading statement…
                                    </td>
                                </tr>
                            ) : (data?.items.length ?? 0) === 0 ? (
                                <tr>
                                    <td colSpan={4} className="px-3 py-8 text-center text-ink-faint">
                                        No ledger lines posted for this account.
                                    </td>
                                </tr>
                            ) : (
                                data?.items.map((line) => (
                                    <tr key={line.id} className="hover:bg-subtle">
                                        <td className="px-3 py-2 text-ink-muted">
                                            {formatDateTime(line.createdAt)}
                                        </td>
                                        <td className="px-3 py-2 text-ink-faint">{shortId(line.journalEntryId)}</td>
                                        <td className="px-3 py-2">
                                            <StatusBadge tone={line.direction === 'DEBIT' ? 'bad' : 'ok'}>
                                                {line.direction}
                                            </StatusBadge>
                                        </td>
                                        <td className="px-3 py-2 text-right font-medium text-ink">
                                            <Money amount={line.amount} currency={account.currency} />
                                        </td>
                                    </tr>
                                ))
                            )}
                            </tbody>
                        </table>
                    </div>

                    {data && data.totalPages > 1 && (
                        <div className="flex items-center justify-between text-xs text-ink-muted">
              <span>
                Page {data.page + 1} of {data.totalPages}
              </span>
                            <div className="inline-flex gap-1.5">
                                <button
                                    type="button"
                                    disabled={page === 0 || loading}
                                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-line bg-surface px-2.5 py-1 hover:bg-rail disabled:opacity-40"
                                >
                                    <ChevronLeft className="h-3.5 w-3.5" />
                                    Prev
                                </button>
                                <button
                                    type="button"
                                    disabled={page + 1 >= data.totalPages || loading}
                                    onClick={() => setPage((p) => p + 1)}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-line bg-surface px-2.5 py-1 hover:bg-rail disabled:opacity-40"
                                >
                                    Next
                                    <ChevronRight className="h-3.5 w-3.5" />
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </SlideOver>
    );
}