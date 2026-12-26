import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck } from 'lucide-react';
import { formatMoney, formatTime } from '../lib/format';
import type { AccountSummary, ReconciliationReport } from '../types/ledger';

interface AccountsStripProps {
    accounts: AccountSummary[];
    reconciliation: ReconciliationReport | null;
    reconciling: boolean;
    onRunReconciliation: () => void;
}

export function AccountsStrip({
                                  accounts,
                                  reconciliation,
                                  reconciling,
                                  onRunReconciliation,
                              }: AccountsStripProps) {
    const matched = reconciliation?.status === 'MATCHED';
    const primaryDelta = reconciliation?.currencyChecks[0]?.netDelta ?? 0;

    return (
        <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex flex-wrap items-center gap-3">
                    <div
                        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold tracking-wide ${
                            reconciliation === null
                                ? 'border-slate-700 bg-slate-800 text-slate-300'
                                : matched
                                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                                    : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                        }`}
                    >
                        {matched ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : reconciliation === null ? (
                            <ShieldCheck className="h-3.5 w-3.5" />
                        ) : (
                            <AlertTriangle className="h-3.5 w-3.5" />
                        )}
                        {reconciliation === null
                            ? 'PENDING CHECK'
                            : matched
                                ? `RECONCILED • DELTA ${formatMoney(primaryDelta)}`
                                : 'DRIFT DETECTED'}
                    </div>

                    {reconciliation && (
                        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
              <span>
                Accounts:{' '}
                  <strong className="font-mono text-slate-200">
                  {reconciliation.totalAccountsChecked}
                </strong>
              </span>
                            <span>
                Outbox Pending:{' '}
                                <strong
                                    className={`font-mono ${
                                        reconciliation.pendingOutboxCount > 0
                                            ? 'text-amber-300'
                                            : 'text-emerald-300'
                                    }`}
                                >
                  {reconciliation.pendingOutboxCount}
                </strong>
              </span>
                            <span>
                Failed:{' '}
                                <strong
                                    className={`font-mono ${
                                        reconciliation.failedOutboxCount > 0 ? 'text-rose-400' : 'text-slate-200'
                                    }`}
                                >
                  {reconciliation.failedOutboxCount}
                </strong>
              </span>
                            <span>Last audit: {formatTime(reconciliation.checkedAt)}</span>
                        </div>
                    )}
                </div>

                <button
                    type="button"
                    onClick={onRunReconciliation}
                    disabled={reconciling}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                    <RefreshCw className={`h-3.5 w-3.5 ${reconciling ? 'animate-spin' : ''}`} />
                    {reconciling ? 'Auditing…' : 'Run Reconciliation'}
                </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {accounts.map((acc) => {
                    const hasDrift = Math.abs(acc.drift) > 0.00001;
                    return (
                        <div
                            key={acc.id}
                            className={`rounded-xl border p-4 transition ${
                                hasDrift
                                    ? 'border-rose-500/50 bg-rose-950/20'
                                    : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                            }`}
                        >
                            <div className="flex items-start justify-between gap-2">
                                <div>
                                    <p className="font-mono text-xs font-semibold text-emerald-400">
                                        {acc.accountCode}
                                    </p>
                                    <p className="text-xs text-slate-400">{acc.ownerName}</p>
                                </div>
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                  {acc.accountType}
                </span>
                            </div>

                            <p
                                className={`mt-3 font-mono text-xl font-semibold tabular-nums ${
                                    acc.balanceSnapshot < 0 ? 'text-amber-300' : 'text-white'
                                }`}
                            >
                                {formatMoney(acc.balanceSnapshot, acc.currency)}
                            </p>

                            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                                <span>Derived: {formatMoney(acc.derivedBalance, acc.currency)}</span>
                                <span
                                    className={`font-mono ${hasDrift ? 'font-semibold text-rose-400' : 'text-emerald-400'}`}
                                >
                  Δ {acc.drift.toFixed(4)}
                </span>
                            </div>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}