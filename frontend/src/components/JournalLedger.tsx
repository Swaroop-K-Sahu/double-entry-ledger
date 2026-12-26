import { useEffect, useMemo, useRef, useState } from 'react';
import {
    ArrowUpRight,
    ChevronDown,
    ChevronRight,
    RotateCcw,
    Search,
} from 'lucide-react';
import { formatLagMs, formatTime, shortId } from '../lib/format';
import type { JournalEntryDetail, OutboxEvent } from '../types/ledger';
import { CopyButton, Money, StatusBadge } from './ui/Primitives';

function outboxTone(status: string | null): 'ok' | 'warn' | 'bad' | 'neutral' {
    if (status === 'PUBLISHED') return 'ok';
    if (status === 'PENDING') return 'warn';
    if (status === 'FAILED') return 'bad';
    return 'neutral';
}

interface JournalTableProps {
    entries: JournalEntryDetail[];
    reversingId: string | null;
    onReverseEntry: (entryId: string) => void;
    compact?: boolean;
    onViewAll?: () => void;
}

export function JournalTable({
                                 entries,
                                 reversingId,
                                 onReverseEntry,
                                 compact = false,
                                 onViewAll,
                             }: JournalTableProps) {
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState<'ALL' | 'POSTED' | 'REVERSED' | 'PENDING'>('ALL');
    const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
    const [confirmReverseId, setConfirmReverseId] = useState<string | null>(null);
    const seededExpand = useRef(false);

    // Auto-expand the newest 3 rows once so double-entry pairing is visible immediately
    useEffect(() => {
        if (!seededExpand.current && entries.length > 0) {
            seededExpand.current = true;
            setExpandedIds(new Set(entries.slice(0, 3).map((e) => e.id)));
        }
    }, [entries]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return entries.filter((entry) => {
            if (filter === 'POSTED' && entry.status !== 'POSTED') return false;
            if (filter === 'REVERSED' && entry.status !== 'REVERSED') return false;
            if (filter === 'PENDING' && entry.outboxStatus !== 'PENDING') return false;
            if (!q) return true;
            return (
                entry.id.toLowerCase().includes(q) ||
                entry.idempotencyKey.toLowerCase().includes(q) ||
                (entry.referenceNote ?? '').toLowerCase().includes(q) ||
                entry.lines.some((l) => l.accountCode.toLowerCase().includes(q))
            );
        });
    }, [entries, filter, search]);

    const visible = compact ? filtered.slice(0, 8) : filtered;

    function toggleRow(id: string) {
        setExpandedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }

    return (
        <div className="overflow-hidden rounded-lg border border-line bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
                <div className="flex items-center gap-3">
                    <div>
                        <h2 className="text-sm font-semibold text-ink">General Ledger</h2>
                        <p className="text-[11px] text-ink-faint">
                            Paired immutable journal entries with linked outbox delivery state.
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {!compact && (
                        <>
                            <div className="relative">
                                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                                <input
                                    type="text"
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    placeholder="Search key, account, memo…"
                                    className="w-52 rounded border border-line bg-subtle py-1.5 pr-2.5 pl-8 text-xs text-ink focus:border-ink focus:bg-surface focus:outline-none"
                                />
                            </div>

                            <div className="inline-flex rounded border border-line bg-subtle p-0.5 text-[11px]">
                                {(['ALL', 'POSTED', 'REVERSED', 'PENDING'] as const).map((tab) => (
                                    <button
                                        key={tab}
                                        type="button"
                                        onClick={() => setFilter(tab)}
                                        className={`cursor-pointer rounded-sm px-2.5 py-1 font-medium transition ${
                                            filter === tab
                                                ? 'bg-surface text-ink shadow-xs'
                                                : 'text-ink-muted hover:text-ink'
                                        }`}
                                    >
                                        {tab === 'ALL'
                                            ? 'All'
                                            : tab === 'POSTED'
                                                ? 'Posted'
                                                : tab === 'REVERSED'
                                                    ? 'Reversed'
                                                    : 'Pending outbox'}
                                    </button>
                                ))}
                            </div>
                        </>
                    )}

                    {compact && onViewAll && (
                        <button
                            type="button"
                            onClick={onViewAll}
                            className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-muted transition hover:text-ink"
                        >
                            Open full ledger
                            <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                    )}
                </div>
            </div>

            <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                    <thead>
                    <tr className="border-b border-line bg-subtle text-[10px] font-medium uppercase tracking-wider text-ink-faint">
                        <th className="w-8 px-2 py-2" />
                        <th className="px-3 py-2">Time</th>
                        <th className="px-3 py-2">Entry / Idempotency Key</th>
                        <th className="px-3 py-2">Narration</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        <th className="px-3 py-2">Outbox</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-4 py-2 text-right">Action</th>
                    </tr>
                    </thead>

                    <tbody className="divide-y divide-line">
                    {visible.map((entry) => {
                        const isOpen = expandedIds.has(entry.id);
                        const isSeed = entry.idempotencyKey.startsWith('OPENING-SEED');
                        const canReverse =
                            entry.status === 'POSTED' && entry.reversalOfId === null && !isSeed;
                        const entryTotal = entry.lines
                            .filter((l) => l.direction === 'DEBIT')
                            .reduce((s, l) => s + l.amount, 0);

                        return (
                            <FragmentRow
                                key={entry.id}
                                entry={entry}
                                isOpen={isOpen}
                                isSeed={isSeed}
                                canReverse={canReverse}
                                entryTotal={entryTotal}
                                reversing={reversingId === entry.id}
                                confirming={confirmReverseId === entry.id}
                                onToggle={() => toggleRow(entry.id)}
                                onStartConfirm={() => setConfirmReverseId(entry.id)}
                                onCancelConfirm={() => setConfirmReverseId(null)}
                                onConfirmReverse={() => {
                                    setConfirmReverseId(null);
                                    onReverseEntry(entry.id);
                                }}
                            />
                        );
                    })}

                    {visible.length === 0 && (
                        <tr>
                            <td colSpan={8} className="px-4 py-10 text-center text-xs text-ink-faint">
                                No journal entries match the current view.
                            </td>
                        </tr>
                    )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

function FragmentRow({
                         entry,
                         isOpen,
                         isSeed,
                         canReverse,
                         entryTotal,
                         reversing,
                         confirming,
                         onToggle,
                         onStartConfirm,
                         onCancelConfirm,
                         onConfirmReverse,
                     }: {
    entry: JournalEntryDetail;
    isOpen: boolean;
    isSeed: boolean;
    canReverse: boolean;
    entryTotal: number;
    reversing: boolean;
    confirming: boolean;
    onToggle: () => void;
    onStartConfirm: () => void;
    onCancelConfirm: () => void;
    onConfirmReverse: () => void;
}) {
    return (
        <>
            <tr onClick={onToggle} className="cursor-pointer transition hover:bg-subtle">
                <td className="px-2 py-2.5 text-center text-ink-faint">
                    {isOpen ? (
                        <ChevronDown className="mx-auto h-3.5 w-3.5" />
                    ) : (
                        <ChevronRight className="mx-auto h-3.5 w-3.5" />
                    )}
                </td>

                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-ink-muted">
                    {formatTime(entry.createdAt)}
                </td>

                <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1 font-mono text-[11px] font-medium text-ink">
                        <span>{shortId(entry.id)}</span>
                        <CopyButton value={entry.id} />
                    </div>
                    <div className="flex max-w-[220px] items-center gap-1 font-mono text-[10px] text-ink-faint">
                        <span className="truncate">{entry.idempotencyKey}</span>
                        <CopyButton value={entry.idempotencyKey} />
                    </div>
                </td>

                <td className="max-w-[200px] truncate px-3 py-2.5 text-ink-muted">
                    {entry.referenceNote || '—'}
                </td>

                <td className="px-3 py-2.5 text-right text-xs font-medium text-ink">
                    <Money amount={entryTotal} currency={entry.currency} />
                </td>

                <td className="px-3 py-2.5">
                    <StatusBadge tone={outboxTone(entry.outboxStatus)} dot>
                        {entry.outboxStatus ?? (isSeed ? 'SEED' : '—')}
                    </StatusBadge>
                </td>

                <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                        <StatusBadge tone={entry.status === 'REVERSED' ? 'neutral' : 'info'}>
                            {entry.status}
                        </StatusBadge>
                        {entry.reversalOfId && <StatusBadge tone="purple">REV</StatusBadge>}
                    </div>
                </td>

                <td
                    className="whitespace-nowrap px-4 py-2.5 text-right"
                    onClick={(e) => e.stopPropagation()}
                >
                    {canReverse &&
                        (confirming ? (
                            <div className="inline-flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={onConfirmReverse}
                                    disabled={reversing}
                                    className="cursor-pointer rounded bg-rose-700 px-2 py-1 text-[10px] font-medium text-white transition hover:bg-rose-800 disabled:opacity-50"
                                >
                                    Confirm
                                </button>
                                <button
                                    type="button"
                                    onClick={onCancelConfirm}
                                    className="cursor-pointer rounded border border-line bg-surface px-2 py-1 text-[10px] text-ink-muted hover:text-ink"
                                >
                                    Cancel
                                </button>
                            </div>
                        ) : (
                            <button
                                type="button"
                                onClick={onStartConfirm}
                                disabled={reversing}
                                className="inline-flex cursor-pointer items-center gap-1 rounded border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-800 disabled:opacity-50"
                            >
                                <RotateCcw className="h-3 w-3" />
                                {reversing ? 'Reversing…' : 'Reverse'}
                            </button>
                        ))}
                </td>
            </tr>

            {isOpen && (
                <tr className="bg-subtle/70">
                    <td colSpan={8} className="px-4 py-2.5 sm:pl-12">
                        <div className="overflow-hidden rounded border border-line bg-surface">
                            <table className="w-full font-mono text-[11px]">
                                <thead>
                                <tr className="border-b border-line bg-subtle text-[9.5px] uppercase tracking-wider text-ink-faint">
                                    <th className="px-3 py-1.5 text-left">Account</th>
                                    <th className="px-3 py-1.5 text-left">Line ID</th>
                                    <th className="px-3 py-1.5 text-right">Debit</th>
                                    <th className="px-3 py-1.5 text-right">Credit</th>
                                </tr>
                                </thead>
                                <tbody className="divide-y divide-line">
                                {entry.lines.map((line) => (
                                    <tr key={line.lineId}>
                                        <td className="px-3 py-1.5 font-medium text-ink">{line.accountCode}</td>
                                        <td className="px-3 py-1.5 text-ink-faint">{shortId(line.lineId)}</td>
                                        <td className="px-3 py-1.5 text-right text-rose-800">
                                            {line.direction === 'DEBIT' ? (
                                                <Money amount={line.amount} currency={entry.currency} />
                                            ) : (
                                                '—'
                                            )}
                                        </td>
                                        <td className="px-3 py-1.5 text-right text-emerald-800">
                                            {line.direction === 'CREDIT' ? (
                                                <Money amount={line.amount} currency={entry.currency} />
                                            ) : (
                                                '—'
                                            )}
                                        </td>
                                    </tr>
                                ))}
                                </tbody>
                            </table>
                        </div>
                    </td>
                </tr>
            )}
        </>
    );
}

export function OutboxTable({ events }: { events: OutboxEvent[] }) {
    const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'PUBLISHED' | 'FAILED'>(
        'ALL',
    );

    const counts = useMemo(
        () => ({
            pending: events.filter((e) => e.status === 'PENDING').length,
            published: events.filter((e) => e.status === 'PUBLISHED').length,
            failed: events.filter((e) => e.status === 'FAILED').length,
        }),
        [events],
    );

    const filtered = useMemo(
        () =>
            statusFilter === 'ALL' ? events : events.filter((e) => e.status === statusFilter),
        [events, statusFilter],
    );

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-3 divide-x divide-line overflow-hidden rounded-lg border border-line bg-surface">
                <div className="px-4 py-3">
                    <div className="font-mono text-xl font-semibold tabular-money text-emerald-800">
                        {counts.published}
                    </div>
                    <div className="text-[11px] uppercase tracking-wider text-ink-faint">Published</div>
                </div>
                <div className="px-4 py-3">
                    <div className="font-mono text-xl font-semibold tabular-money text-amber-800">
                        {counts.pending}
                    </div>
                    <div className="text-[11px] uppercase tracking-wider text-ink-faint">Pending</div>
                </div>
                <div className="px-4 py-3">
                    <div className="font-mono text-xl font-semibold tabular-money text-rose-800">
                        {counts.failed}
                    </div>
                    <div className="text-[11px] uppercase tracking-wider text-ink-faint">Failed / DLQ</div>
                </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-line bg-surface">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                    <div>
                        <h2 className="text-sm font-semibold text-ink">Transactional Outbox Queue</h2>
                        <p className="text-[11px] text-ink-faint">
                            Latest 50 rows polled by <code className="font-mono">FOR UPDATE SKIP LOCKED</code>{' '}
                            relay into Kafka.
                        </p>
                    </div>
                    <div className="inline-flex rounded border border-line bg-subtle p-0.5 text-[11px]">
                        {(['ALL', 'PUBLISHED', 'PENDING', 'FAILED'] as const).map((tab) => (
                            <button
                                key={tab}
                                type="button"
                                onClick={() => setStatusFilter(tab)}
                                className={`cursor-pointer rounded-sm px-2.5 py-1 font-medium transition ${
                                    statusFilter === tab
                                        ? 'bg-surface text-ink shadow-xs'
                                        : 'text-ink-muted hover:text-ink'
                                }`}
                            >
                                {tab === 'ALL' ? 'All' : tab.charAt(0) + tab.slice(1).toLowerCase()}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full text-left font-mono text-[11px]">
                        <thead>
                        <tr className="border-b border-line bg-subtle text-[10px] uppercase tracking-wider text-ink-faint">
                            <th className="px-4 py-2">Event</th>
                            <th className="px-4 py-2">Aggregate</th>
                            <th className="px-4 py-2">Topic</th>
                            <th className="px-4 py-2">Status</th>
                            <th className="px-4 py-2 text-right">Retries</th>
                            <th className="px-4 py-2">Created</th>
                            <th className="px-4 py-2 text-right">Publish lag</th>
                        </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                        {filtered.map((ev) => (
                            <tr key={ev.id} className="hover:bg-subtle">
                                <td className="px-4 py-2.5 font-medium text-ink">{ev.eventType}</td>
                                <td className="px-4 py-2.5 text-ink-faint">
                    <span className="inline-flex items-center gap-1">
                      {shortId(ev.aggregateId)}
                        <CopyButton value={ev.aggregateId} />
                    </span>
                                </td>
                                <td className="px-4 py-2.5 text-ink-muted">{ev.topic}</td>
                                <td className="px-4 py-2.5">
                                    <StatusBadge tone={outboxTone(ev.status)} dot>
                                        {ev.status}
                                    </StatusBadge>
                                </td>
                                <td className="px-4 py-2.5 text-right text-ink-muted">{ev.retryCount}</td>
                                <td className="px-4 py-2.5 text-ink-muted">{formatTime(ev.createdAt)}</td>
                                <td className="px-4 py-2.5 text-right text-ink">
                                    {formatLagMs(ev.createdAt, ev.publishedAt)}
                                </td>
                            </tr>
                        ))}
                        {filtered.length === 0 && (
                            <tr>
                                <td colSpan={7} className="px-4 py-8 text-center text-ink-faint">
                                    No outbox events match this filter.
                                </td>
                            </tr>
                        )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}