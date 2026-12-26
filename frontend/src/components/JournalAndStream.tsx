import { useState } from 'react';
import { BookOpen, Radio, RotateCcw, Trash2 } from 'lucide-react';
import { formatMoney, formatTime, shortId } from '../lib/format';
import type { StreamStatus } from '../hooks/useLedgerStream';
import type { JournalEntryDetail, LiveLedgerEvent, OutboxEvent } from '../types/ledger';

interface JournalAndStreamProps {
    journalEntries: JournalEntryDetail[];
    outboxEvents: OutboxEvent[];
    streamStatus: StreamStatus;
    liveEvents: LiveLedgerEvent[];
    reversingId: string | null;
    onReverseEntry: (entryId: string) => void;
    onClearStream: () => void;
}

function OutboxBadge({ status }: { status: string | null }) {
    if (!status) {
        return (
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
        SEED
      </span>
        );
    }
    const color =
        status === 'PUBLISHED'
            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
            : status === 'PENDING'
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                : 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    return (
        <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${color}`}>
      {status}
    </span>
    );
}

export function JournalAndStream({
                                     journalEntries,
                                     outboxEvents,
                                     streamStatus,
                                     liveEvents,
                                     reversingId,
                                     onReverseEntry,
                                     onClearStream,
                                 }: JournalAndStreamProps) {
    const [activeTab, setActiveTab] = useState<'journal' | 'outbox'>('journal');

    return (
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Left 2/3: Paired Double-Entry Journal & Outbox Queue */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-2">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                        <BookOpen className="h-4 w-4 text-emerald-400" />
                        Double-Entry Journal &amp; Outbox
                    </h2>

                    <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
                        <button
                            type="button"
                            onClick={() => setActiveTab('journal')}
                            className={`cursor-pointer rounded-md px-3 py-1 font-medium transition ${
                                activeTab === 'journal'
                                    ? 'bg-slate-800 text-white'
                                    : 'text-slate-400 hover:text-slate-200'
                            }`}
                        >
                            Paired Journal ({journalEntries.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('outbox')}
                            className={`cursor-pointer rounded-md px-3 py-1 font-medium transition ${
                                activeTab === 'outbox'
                                    ? 'bg-slate-800 text-white'
                                    : 'text-slate-400 hover:text-slate-200'
                            }`}
                        >
                            Outbox Queue ({outboxEvents.length})
                        </button>
                    </div>
                </div>

                {activeTab === 'journal' ? (
                    <div className="max-h-[460px] space-y-3 overflow-y-auto pr-1">
                        {journalEntries.map((entry) => {
                            const isSeed = entry.idempotencyKey.startsWith('OPENING-SEED');
                            const canReverse =
                                entry.status === 'POSTED' && entry.reversalOfId === null && !isSeed;

                            return (
                                <div
                                    key={entry.id}
                                    className="rounded-lg border border-slate-800 bg-slate-950/70 p-3"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                                        <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-200">
                          {shortId(entry.id)}
                        </span>
                                                <span
                                                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                                        entry.status === 'REVERSED'
                                                            ? 'bg-slate-700 text-slate-300'
                                                            : 'bg-sky-500/15 text-sky-300'
                                                    }`}
                                                >
                          {entry.status}
                        </span>
                                                {entry.reversalOfId && (
                                                    <span className="rounded bg-purple-500/15 px-1.5 py-0.5 font-mono text-[10px] text-purple-300">
                            REVERSAL
                          </span>
                                                )}
                                                <OutboxBadge status={entry.outboxStatus} />
                                            </div>
                                            <p className="mt-1 truncate text-[11px] text-slate-400">
                                                {entry.referenceNote || '—'} • Key:{' '}
                                                <span className="font-mono text-slate-300">{entry.idempotencyKey}</span>
                                            </p>
                                        </div>

                                        <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-500">
                        {formatTime(entry.createdAt)}
                      </span>
                                            {canReverse && (
                                                <button
                                                    type="button"
                                                    onClick={() => onReverseEntry(entry.id)}
                                                    disabled={reversingId === entry.id}
                                                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50"
                                                >
                                                    <RotateCcw className="h-3 w-3" />
                                                    {reversingId === entry.id ? 'Reversing…' : 'Reverse'}
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    <div className="mt-2 space-y-1">
                                        {entry.lines.map((line) => (
                                            <div
                                                key={line.lineId}
                                                className="flex items-center justify-between rounded px-2 py-1 font-mono text-xs odd:bg-slate-900/40"
                                            >
                                                <div className="flex items-center gap-2">
                          <span
                              className={`w-14 rounded px-1.5 py-0.5 text-center text-[10px] font-semibold ${
                                  line.direction === 'DEBIT'
                                      ? 'bg-rose-500/15 text-rose-300'
                                      : 'bg-emerald-500/15 text-emerald-300'
                              }`}
                          >
                            {line.direction}
                          </span>
                                                    <span className="text-slate-200">{line.accountCode}</span>
                                                </div>
                                                <span className="tabular-nums text-slate-100">
                          {formatMoney(line.amount, entry.currency)}
                        </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                        {journalEntries.length === 0 && (
                            <p className="py-8 text-center text-sm text-slate-500">No journal entries yet.</p>
                        )}
                    </div>
                ) : (
                    <div className="max-h-[460px] overflow-x-auto overflow-y-auto">
                        <table className="w-full text-left font-mono text-xs">
                            <thead className="sticky top-0 bg-slate-900 text-[10px] uppercase tracking-wider text-slate-400">
                            <tr>
                                <th className="px-2 py-2">Event</th>
                                <th className="px-2 py-2">Status</th>
                                <th className="px-2 py-2">Retries</th>
                                <th className="px-2 py-2">Created</th>
                                <th className="px-2 py-2">Published</th>
                            </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/70">
                            {outboxEvents.map((ev) => (
                                <tr key={ev.id} className="hover:bg-slate-800/40">
                                    <td className="px-2 py-2">
                                        <div className="text-slate-200">{ev.eventType}</div>
                                        <div className="text-[10px] text-slate-500">{ev.topic}</div>
                                    </td>
                                    <td className="px-2 py-2">
                                        <OutboxBadge status={ev.status} />
                                    </td>
                                    <td className="px-2 py-2 text-slate-300">{ev.retryCount}</td>
                                    <td className="px-2 py-2 text-slate-400">{formatTime(ev.createdAt)}</td>
                                    <td className="px-2 py-2 text-slate-400">
                                        {ev.publishedAt ? formatTime(ev.publishedAt) : '—'}
                                    </td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Right 1/3: Live Kafka -> SSE Feed */}
            <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                    <div>
                        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                            <Radio className="h-4 w-4 text-sky-400" />
                            Live Kafka → SSE Feed
                        </h2>
                        <div className="mt-1 inline-flex items-center gap-1.5 text-[11px]">
              <span
                  className={`h-2 w-2 rounded-full ${
                      streamStatus === 'connected'
                          ? 'bg-emerald-400 animate-pulse'
                          : streamStatus === 'reconnecting'
                              ? 'bg-amber-400'
                              : 'bg-slate-500'
                  }`}
              />
                            <span className="capitalize text-slate-400">{streamStatus}</span>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={onClearStream}
                        title="Clear stream view"
                        className="cursor-pointer rounded-lg border border-slate-800 p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
                    >
                        <Trash2 className="h-3.5 w-3.5" />
                    </button>
                </div>

                <div className="max-h-[460px] flex-1 space-y-2 overflow-y-auto pr-1">
                    {liveEvents.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                            Submit a transfer or run the Concurrency Arena to watch events flow from PostgreSQL
                            Outbox → Kafka 4.4 → SSE here in real time.
                        </div>
                    ) : (
                        liveEvents.map((ev) => (
                            <div
                                key={ev.eventId}
                                className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-xs"
                            >
                                <div className="flex items-center justify-between gap-2">
                  <span
                      className={`font-mono text-[10px] font-semibold ${
                          ev.eventType === 'TRANSFER_REVERSED'
                              ? 'text-purple-300'
                              : 'text-emerald-300'
                      }`}
                  >
                    {ev.eventType}
                  </span>
                                    <span className="font-mono text-[10px] text-slate-500">
                    {formatTime(ev.occurredAt)}
                  </span>
                                </div>
                                <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                                    {formatMoney(ev.amount, ev.currency)}
                                </p>
                                {ev.note && <p className="truncate text-[11px] text-slate-400">{ev.note}</p>}
                                <p className="mt-1 font-mono text-[10px] text-slate-500">
                                    p{ev.partition}:off{ev.offset} • {shortId(ev.eventId)}
                                </p>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </section>
    );
}