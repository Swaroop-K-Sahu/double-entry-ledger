import { useState } from 'react';
import {
    AlertCircle,
    ArrowUpDown,
    ChevronDown,
    ChevronRight,
    CopyCheck,
    KeyRound,
    Send,
    ShieldAlert,
} from 'lucide-react';
import { ledgerApi } from '../lib/api';
import { formatMoney, generateKey, shortId } from '../lib/format';
import type {
    AccountSummary,
    ApiResult,
    TransferRequest,
    TransferResponse,
} from '../types/ledger';
import { CopyButton, Money, StatusBadge } from './ui/Primitives';

interface TransferComposerProps {
    accounts: AccountSummary[];
    onTransferComplete: () => void;
    layout?: 'stacked' | 'split';
}

const PRESET_AMOUNTS = ['100', '500', '1000', '5000'];

export function TransferComposer({
                                     accounts,
                                     onTransferComplete,
                                     layout = 'stacked',
                                 }: TransferComposerProps) {
    const [sourceId, setSourceId] = useState('');
    const [destId, setDestId] = useState('');
    const [amount, setAmount] = useState('500.00');
    const [note, setNote] = useState('Split dinner payment');
    const [idempotencyKey, setIdempotencyKey] = useState(() => generateKey('demo'));

    const [busy, setBusy] = useState(false);
    const [showRawJson, setShowRawJson] = useState(layout === 'split');
    const [lastSubmitted, setLastSubmitted] = useState<{
        key: string;
        payload: TransferRequest;
    } | null>(null);
    const [lastResult, setLastResult] = useState<ApiResult<TransferResponse> | null>(null);

    const defaultSource = accounts.find((a) => a.accountCode === 'USER-ALICE') ?? accounts[0];
    const defaultDest =
        accounts.find((a) => a.accountCode === 'USER-BOB') ??
        accounts.find((a) => a.id !== defaultSource?.id) ??
        accounts[1];
    const activeSourceId = sourceId || defaultSource?.id || '';
    const activeDestId = destId || defaultDest?.id || '';

    const sourceAcc = accounts.find((a) => a.id === activeSourceId);
    const destAcc = accounts.find((a) => a.id === activeDestId);
    const parsedAmount = Number(amount);
    const validAmount = Number.isFinite(parsedAmount) && parsedAmount > 0;
    const sameAccount = Boolean(activeSourceId && activeDestId && activeSourceId === activeDestId);


    const projectedSource =
        sourceAcc && validAmount ? sourceAcc.balanceSnapshot - parsedAmount : null;
    const projectedDest =
        destAcc && validAmount ? destAcc.balanceSnapshot + parsedAmount : null;
    const willOverdraft =
        sourceAcc && !sourceAcc.allowNegative && projectedSource !== null && projectedSource < 0;

    async function sendTransfer(key: string, payload: TransferRequest, recordAsLast: boolean) {
        setBusy(true);
        const res = await ledgerApi.submitTransfer(key, payload);
        setLastResult(res);
        if (recordAsLast && res.ok) {
            setLastSubmitted({ key, payload });
        }
        setBusy(false);
        onTransferComplete();
    }

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        if (!activeSourceId || !activeDestId || sameAccount || !validAmount) return;
        const payload: TransferRequest = {
            sourceAccountId: activeSourceId,
            destinationAccountId: activeDestId,
            amount: parsedAmount,
            currency: sourceAcc?.currency ?? 'INR',
            referenceNote: note.trim(),
        };
        await sendTransfer(idempotencyKey.trim(), payload, true);
    }

    async function handleReplay() {
        if (!lastSubmitted) return;
        await sendTransfer(lastSubmitted.key, lastSubmitted.payload, false);
    }

    async function handleTamperConflict() {
        if (!lastSubmitted) return;
        await sendTransfer(
            lastSubmitted.key,
            { ...lastSubmitted.payload, amount: lastSubmitted.payload.amount + 100 },
            false,
        );
    }

    function handleSwapAccounts() {
        setSourceId(activeDestId);
        setDestId(activeSourceId);
    }

    function handleNewKey() {
        setIdempotencyKey(generateKey('demo'));
        setLastResult(null);
    }

    const formCard = (
        <div className="rounded-lg border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <div>
                    <h2 className="text-sm font-semibold text-ink">Post Transfer</h2>
                    <p className="text-[11px] text-ink-faint">
                        Atomic balanced DEBIT / CREDIT posting with two-layer idempotency.
                    </p>
                </div>
                <StatusBadge tone="neutral">POST /transfers</StatusBadge>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 p-4">
                {/* Source / Destination paired with Swap button */}
                <div className="relative rounded-md border border-line bg-subtle p-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="block space-y-1">
              <span className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
                <span>Source account</span>
                <span className="font-mono text-[10px] font-semibold text-rose-700">DEBIT</span>
              </span>
                            <select
                                value={activeSourceId}
                                onChange={(e) => setSourceId(e.target.value)}
                                className="w-full rounded border border-line bg-surface px-2.5 py-2 text-xs text-ink focus:border-ink focus:outline-none"
                            >
                                {accounts.map((a) => (
                                    <option key={a.id} value={a.id}>
                                        {a.accountCode} · {formatMoney(a.balanceSnapshot, a.currency)}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <label className="block space-y-1">
              <span className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
                <span>Destination account</span>
                <span className="font-mono text-[10px] font-semibold text-emerald-800">
                  CREDIT
                </span>
              </span>
                            <select
                                value={activeDestId}
                                onChange={(e) => setDestId(e.target.value)}
                                className="w-full rounded border border-line bg-surface px-2.5 py-2 text-xs text-ink focus:border-ink focus:outline-none"
                            >
                                {accounts.map((a) => (
                                    <option key={a.id} value={a.id}>
                                        {a.accountCode} · {formatMoney(a.balanceSnapshot, a.currency)}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>

                    <button
                        type="button"
                        onClick={handleSwapAccounts}
                        title="Swap source and destination"
                        className="mt-2 inline-flex cursor-pointer items-center gap-1 rounded border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:border-line-strong hover:text-ink sm:mt-2.5"
                    >
                        <ArrowUpDown className="h-3 w-3" />
                        Swap direction
                    </button>

                    {sameAccount && (
                        <p className="mt-2 text-[11px] text-rose-700">
                            Source and destination accounts must differ.
                        </p>
                    )}
                </div>

                {/* Amount & Preset Chips */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                        <label className="block text-[11px] font-medium text-ink-muted">
                            Amount ({sourceAcc?.currency ?? 'INR'})
                        </label>
                        <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            required
                            className="w-full rounded border border-line bg-surface px-2.5 py-2 font-mono text-sm tabular-money text-ink focus:border-ink focus:outline-none"
                        />
                        <div className="flex flex-wrap gap-1.5">
                            {PRESET_AMOUNTS.map((val) => (
                                <button
                                    key={val}
                                    type="button"
                                    onClick={() => setAmount(val)}
                                    className={`cursor-pointer rounded border px-2 py-0.5 font-mono text-[10px] transition ${
                                        Number(amount) === Number(val)
                                            ? 'border-ink bg-ink text-white'
                                            : 'border-line bg-subtle text-ink-muted hover:border-line-strong hover:text-ink'
                                    }`}
                                >
                                    ₹{Number(val).toLocaleString('en-IN')}
                                </button>
                            ))}
                            {sourceAcc && !sourceAcc.allowNegative && sourceAcc.balanceSnapshot > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setAmount(sourceAcc.balanceSnapshot.toFixed(2))}
                                    className="cursor-pointer rounded border border-line bg-subtle px-2 py-0.5 font-mono text-[10px] text-ink-muted transition hover:border-line-strong hover:text-ink"
                                >
                                    Max
                                </button>
                            )}
                        </div>
                    </div>

                    <label className="block space-y-1.5">
                        <span className="text-[11px] font-medium text-ink-muted">Reference narration</span>
                        <input
                            type="text"
                            maxLength={255}
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            placeholder="Optional ledger memo"
                            className="w-full rounded border border-line bg-surface px-2.5 py-2 text-xs text-ink focus:border-ink focus:outline-none"
                        />
                        {sourceAcc && destAcc && projectedSource !== null && projectedDest !== null && (
                            <div
                                className={`rounded border px-2.5 py-1.5 font-mono text-[10px] leading-relaxed ${
                                    willOverdraft
                                        ? 'border-rose-200 bg-rose-50 text-rose-800'
                                        : 'border-line bg-subtle text-ink-muted'
                                }`}
                            >
                                <div>
                                    {sourceAcc.accountCode} → <Money amount={projectedSource} currency={sourceAcc.currency} />
                                    {willOverdraft && ' (server will reject 422)'}
                                </div>
                                <div>
                                    {destAcc.accountCode} → <Money amount={projectedDest} currency={destAcc.currency} />
                                </div>
                            </div>
                        )}
                    </label>
                </div>

                {/* Idempotency Key */}
                <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
                        <span>Idempotency-Key header</span>
                        <CopyButton value={idempotencyKey} label="Copy" />
                    </div>
                    <div className="flex gap-2">
                        <input
                            type="text"
                            value={idempotencyKey}
                            onChange={(e) => setIdempotencyKey(e.target.value)}
                            required
                            className="flex-1 rounded border border-line bg-subtle px-2.5 py-2 font-mono text-xs text-ink focus:border-ink focus:bg-surface focus:outline-none"
                        />
                        <button
                            type="button"
                            onClick={handleNewKey}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition hover:bg-rail"
                        >
                            <KeyRound className="h-3.5 w-3.5 text-ink-muted" />
                            New key
                        </button>
                    </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                    <button
                        type="submit"
                        disabled={busy || accounts.length < 2 || sameAccount || !validAmount}
                        className="inline-flex cursor-pointer items-center gap-2 rounded bg-ink px-4 py-2 text-xs font-medium text-white transition hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <Send className="h-3.5 w-3.5" />
                        {busy ? 'Posting…' : 'Post transfer'}
                    </button>

                    <button
                        type="button"
                        onClick={handleReplay}
                        disabled={busy || !lastSubmitted}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition hover:border-amber-400 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <CopyCheck className="h-3.5 w-3.5 text-amber-700" />
                        Replay same key
                    </button>

                    <button
                        type="button"
                        onClick={handleTamperConflict}
                        disabled={busy || !lastSubmitted}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition hover:border-rose-400 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <ShieldAlert className="h-3.5 w-3.5 text-rose-700" />
                        Tamper +₹100 (409)
                    </button>
                </div>
            </form>
        </div>
    );

    const wireInspector = (
        <div className="rounded-lg border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
          HTTP Receipt &amp; Wire Inspector
        </span>
                {lastResult && (
                    <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-ink-faint">
              {lastResult.durationMs} ms
            </span>
                        <StatusBadge
                            tone={
                                !lastResult.ok
                                    ? 'bad'
                                    : lastResult.replayedHeader
                                        ? 'warn'
                                        : 'ok'
                            }
                        >
                            HTTP {lastResult.status}
                        </StatusBadge>
                    </div>
                )}
            </div>

            {!lastResult ? (
                <div className="px-4 py-8 text-center text-xs text-ink-faint">
                    Submit a transfer to inspect the response headers, idempotency replay flag, and JSON
                    payload.
                </div>
            ) : (
                <div className="space-y-3 p-4 text-xs">
                    <div
                        className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 ${
                            !lastResult.ok
                                ? 'border-rose-200 bg-rose-50/70 text-rose-900'
                                : lastResult.replayedHeader
                                    ? 'border-amber-200 bg-amber-50/70 text-amber-900'
                                    : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                        }`}
                    >
                        {!lastResult.ok ? (
                            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        ) : (
                            <CopyCheck className="mt-0.5 h-4 w-4 shrink-0" />
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                            {lastResult.ok && lastResult.data ? (
                                <>
                                    <p className="font-medium">
                                        {lastResult.replayedHeader
                                            ? 'Idempotent replay — returned stored receipt, zero double-debit.'
                                            : 'Committed — balanced pair posted and outbox event queued.'}
                                    </p>
                                    <p className="font-mono text-[11px] opacity-80">
                                        entry={shortId(lastResult.data.journalEntryId)} · X-Idempotent-Replay:{' '}
                                        {String(lastResult.replayedHeader)}
                                    </p>
                                </>
                            ) : (
                                <>
                                    <p className="font-medium">{lastResult.error?.title ?? 'Request rejected'}</p>
                                    <p className="text-[11px] opacity-85">{lastResult.error?.detail}</p>
                                </>
                            )}
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => setShowRawJson((v) => !v)}
                        className="inline-flex cursor-pointer items-center gap-1 font-mono text-[11px] text-ink-muted hover:text-ink"
                    >
                        {showRawJson ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        {showRawJson ? 'Hide raw HTTP envelope' : 'Show raw HTTP envelope'}
                    </button>

                    {showRawJson && (
                        <div className="space-y-2 rounded-md border border-line bg-subtle p-3 font-mono text-[11px] text-ink">
                            <div className="text-ink-muted">
                                {lastResult.requestMethod} {lastResult.requestPath}
                            </div>
                            {lastResult.requestHeaders?.['Idempotency-Key'] && (
                                <div className="break-all text-ink-faint">
                                    Idempotency-Key: {lastResult.requestHeaders['Idempotency-Key']}
                                </div>
                            )}
                            <pre className="max-h-56 overflow-auto rounded border border-line bg-surface p-2.5 text-[10.5px] leading-relaxed">
                {JSON.stringify(lastResult.data ?? lastResult.error, null, 2)}
              </pre>
                        </div>
                    )}
                </div>
            )}
        </div>
    );

    if (layout === 'split') {
        return (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="lg:col-span-7">{formCard}</div>
                <div className="lg:col-span-5">{wireInspector}</div>
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {formCard}
            {wireInspector}
        </div>
    );
}