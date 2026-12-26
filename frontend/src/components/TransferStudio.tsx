import { useEffect, useState } from 'react';
import { AlertCircle, ArrowRightLeft, CopyCheck, KeyRound, ShieldAlert } from 'lucide-react';
import { ledgerApi } from '../lib/api';
import { formatMoney, generateKey, shortId } from '../lib/format';
import type { AccountSummary, ApiResult, TransferRequest, TransferResponse } from '../types/ledger';

interface TransferStudioProps {
    accounts: AccountSummary[];
    onTransferComplete: () => void;
}

export function TransferStudio({ accounts, onTransferComplete }: TransferStudioProps) {
    const [sourceId, setSourceId] = useState('');
    const [destId, setDestId] = useState('');
    const [amount, setAmount] = useState('500.00');
    const [note, setNote] = useState('Split dinner payment');
    const [idempotencyKey, setIdempotencyKey] = useState(() => generateKey('demo'));

    const [busy, setBusy] = useState(false);
    const [lastSubmitted, setLastSubmitted] = useState<{
        key: string;
        payload: TransferRequest;
    } | null>(null);
    const [lastResult, setLastResult] = useState<ApiResult<TransferResponse> | null>(null);

    useEffect(() => {
        if (accounts.length >= 2 && !sourceId && !destId) {
            const alice = accounts.find((a) => a.accountCode === 'USER-ALICE') ?? accounts[0];
            const bob = accounts.find((a) => a.accountCode === 'USER-BOB') ?? accounts[1];
            setSourceId(alice.id);
            setDestId(bob.id);
        }
    }, [accounts, sourceId, destId]);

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
        const numericAmount = Number(amount);
        if (!sourceId || !destId || !Number.isFinite(numericAmount) || numericAmount <= 0) {
            return;
        }
        const sourceAcc = accounts.find((a) => a.id === sourceId);
        const payload: TransferRequest = {
            sourceAccountId: sourceId,
            destinationAccountId: destId,
            amount: numericAmount,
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

    function handleNewKey() {
        setIdempotencyKey(generateKey('demo'));
        setLastResult(null);
    }

    return (
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                    <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                        <ArrowRightLeft className="h-4 w-4 text-emerald-400" />
                        Transfer Studio &amp; Idempotency Lab
                    </h2>
                    <p className="text-xs text-slate-400">
                        Test atomic double-entry posting, duplicate replay protection, and payload-tamper guards.
                    </p>
                </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1">
                        <span className="text-xs text-slate-400">From (DEBIT)</span>
                        <select
                            value={sourceId}
                            onChange={(e) => setSourceId(e.target.value)}
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                        >
                            {accounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                    {a.accountCode} ({formatMoney(a.balanceSnapshot, a.currency)})
                                </option>
                            ))}
                        </select>
                    </label>

                    <label className="space-y-1">
                        <span className="text-xs text-slate-400">To (CREDIT)</span>
                        <select
                            value={destId}
                            onChange={(e) => setDestId(e.target.value)}
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                        >
                            {accounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                    {a.accountCode} ({formatMoney(a.balanceSnapshot, a.currency)})
                                </option>
                            ))}
                        </select>
                    </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1">
                        <span className="text-xs text-slate-400">Amount (INR)</span>
                        <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            required
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                        />
                    </label>

                    <label className="space-y-1">
                        <span className="text-xs text-slate-400">Reference Note</span>
                        <input
                            type="text"
                            maxLength={255}
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            placeholder="Optional narration"
                            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                        />
                    </label>
                </div>

                <div className="space-y-1">
                    <span className="text-xs text-slate-400">Idempotency-Key Header</span>
                    <div className="flex gap-2">
                        <input
                            type="text"
                            value={idempotencyKey}
                            onChange={(e) => setIdempotencyKey(e.target.value)}
                            required
                            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-amber-300 focus:border-emerald-500 focus:outline-none"
                        />
                        <button
                            type="button"
                            onClick={handleNewKey}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
                        >
                            <KeyRound className="h-3.5 w-3.5" />
                            New Key
                        </button>
                    </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                    <button
                        type="submit"
                        disabled={busy || accounts.length < 2}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {busy ? 'Posting…' : 'Submit Transfer'}
                    </button>

                    <button
                        type="button"
                        onClick={handleReplay}
                        disabled={busy || !lastSubmitted}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <CopyCheck className="h-3.5 w-3.5" />
                        Replay Same Request
                    </button>

                    <button
                        type="button"
                        onClick={handleTamperConflict}
                        disabled={busy || !lastSubmitted}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Tamper (+₹100, Expect 409)
                    </button>
                </div>
            </form>

            {lastResult && (
                <div
                    className={`mt-4 rounded-lg border p-3 text-xs ${
                        !lastResult.ok
                            ? 'border-rose-500/40 bg-rose-950/30 text-rose-200'
                            : lastResult.replayedHeader
                                ? 'border-amber-500/40 bg-amber-950/30 text-amber-100'
                                : 'border-emerald-500/40 bg-emerald-950/30 text-emerald-100'
                    }`}
                >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono font-semibold">
            <span className="inline-flex items-center gap-1.5">
              {!lastResult.ok ? (
                  <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
              ) : (
                  <CopyCheck className="h-3.5 w-3.5" />
              )}
                HTTP {lastResult.status}
                {lastResult.ok && lastResult.replayedHeader && ' • X-Idempotent-Replay: true'}
                {lastResult.ok && !lastResult.replayedHeader && ' • X-Idempotent-Replay: false'}
            </span>
                        <span className="text-slate-400">{lastResult.durationMs} ms</span>
                    </div>

                    {lastResult.ok && lastResult.data ? (
                        <div className="mt-2 space-y-1 text-slate-200">
                            <p>
                                {lastResult.replayedHeader
                                    ? 'Returned cached original receipt without double-debiting.'
                                    : 'Posted balanced DEBIT/CREDIT pair and queued Outbox event.'}
                            </p>
                            <p className="font-mono text-[11px] text-slate-300">
                                Entry: {shortId(lastResult.data.journalEntryId)} • Key:{' '}
                                {lastResult.data.idempotencyKey}
                            </p>
                        </div>
                    ) : (
                        <div className="mt-1.5">
                            <p className="font-semibold">{lastResult.error?.title}</p>
                            <p className="text-slate-300">{lastResult.error?.detail}</p>
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}