import { AlertTriangle, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { shortId } from '../lib/format';
import type { AccountSummary, ReconciliationReport } from '../types/ledger';
import { CopyButton, Money, StatusBadge } from './ui/Primitives';

interface AccountsSheetProps {
    accounts: AccountSummary[];
    reconciliation: ReconciliationReport | null;
    journalCount: number;
    onSelectAccount: (account: AccountSummary) => void;
    onOpenReconciliation: () => void;
}

export function AccountsSheet({
                                  accounts,
                                  reconciliation,
                                  journalCount,
                                  onSelectAccount,
                                  onOpenReconciliation,
                              }: AccountsSheetProps) {
    const matched = reconciliation?.status === 'MATCHED';
    const primaryDelta = reconciliation?.currencyChecks[0]?.netDelta ?? 0;

    // Under double-entry accounting, customer wallet liabilities + clearing pool = 0
    const customerLiabilities = accounts
        .filter((a) => !a.allowNegative)
        .reduce((sum, a) => sum + a.balanceSnapshot, 0);
    const clearingTotal = accounts
        .filter((a) => a.allowNegative)
        .reduce((sum, a) => sum + a.balanceSnapshot, 0);

    return (
        <div className="space-y-4">
            {/* Hairline KPI Strip */}
            <div className="grid grid-cols-1 divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
                <button
                    type="button"
                    onClick={onOpenReconciliation}
                    className="cursor-pointer px-4 py-3.5 text-left transition hover:bg-subtle"
                >
                    <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-ink-faint">
              Ledger Delta
            </span>
                        {reconciliation &&
                            (matched ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                            ) : (
                                <AlertTriangle className="h-3.5 w-3.5 text-rose-700" />
                            ))}
                    </div>
                    <div className="mt-1.5 text-xl font-semibold text-ink">
                        <Money
                            amount={primaryDelta}
                            className={
                                reconciliation === null
                                    ? 'text-ink-muted'
                                    : matched
                                        ? 'text-emerald-800'
                                        : 'text-rose-800'
                            }
                        />
                    </div>
                    <p className="mt-1 text-[11px] text-ink-faint">
                        {reconciliation === null
                            ? 'Awaiting audit run'
                            : matched
                                ? `Balanced across ${reconciliation.totalAccountsChecked} accounts`
                                : 'Drift detected — click to inspect'}
                    </p>
                </button>

                <div className="px-4 py-3.5">
          <span className="text-[11px] font-medium uppercase tracking-wider text-ink-faint">
            Wallet Liabilities
          </span>
                    <div className="mt-1.5 text-xl font-semibold text-ink">
                        <Money amount={customerLiabilities} />
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-ink-faint">
                        Clearing offset: <Money amount={clearingTotal} />
                    </p>
                </div>

                <div className="px-4 py-3.5">
          <span className="text-[11px] font-medium uppercase tracking-wider text-ink-faint">
            Outbox Queue
          </span>
                    <div className="mt-1.5 flex items-baseline gap-2">
            <span
                className={`font-mono text-xl font-semibold tabular-money ${
                    (reconciliation?.pendingOutboxCount ?? 0) > 0 ? 'text-amber-800' : 'text-ink'
                }`}
            >
              {reconciliation?.pendingOutboxCount ?? '—'}
            </span>
                        <span className="text-xs text-ink-faint">pending</span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-ink-faint">
                        Failed / DLQ: {reconciliation?.failedOutboxCount ?? 0}
                    </p>
                </div>

                <div className="px-4 py-3.5">
          <span className="text-[11px] font-medium uppercase tracking-wider text-ink-faint">
            Recent Journal Window
          </span>
                    <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-semibold tabular-money text-ink">
              {journalCount}
            </span>
                        <span className="text-xs text-ink-faint">entries loaded</span>
                    </div>
                    <p className="mt-1 text-[11px] text-ink-faint">Append-only · immutable triggers</p>
                </div>
            </div>

            {/* Institutional Accounts Sheet */}
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
                <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                    <div>
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink">
                            Chart of Accounts
                        </h2>
                    </div>
                    <span className="text-[11px] text-ink-faint">
            Click any row to view posted ledger statement
          </span>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                        <thead>
                        <tr className="border-b border-line bg-subtle text-[10px] font-medium uppercase tracking-wider text-ink-faint">
                            <th className="px-4 py-2">Account</th>
                            <th className="px-4 py-2">Class</th>
                            <th className="hidden px-4 py-2 md:table-cell">ID</th>
                            <th className="px-4 py-2 text-right">Snapshot Balance</th>
                            <th className="hidden px-4 py-2 text-right sm:table-cell">Derived Sum</th>
                            <th className="px-4 py-2 text-right">Drift (Δ)</th>
                            <th className="px-4 py-2 text-right">Statement</th>
                        </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                        {accounts.map((acc) => {
                            const hasDrift = Math.abs(acc.drift) > 0.00001;
                            return (
                                <tr
                                    key={acc.id}
                                    onClick={() => onSelectAccount(acc)}
                                    className={`group cursor-pointer transition ${
                                        hasDrift ? 'bg-rose-50/40 hover:bg-rose-50' : 'hover:bg-subtle'
                                    }`}
                                >
                                    <td className="px-4 py-2.5">
                                        <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-ink">
                          {acc.accountCode}
                        </span>
                                            {acc.allowNegative && (
                                                <span className="rounded border border-line bg-rail px-1 py-0.5 font-mono text-[9px] uppercase text-ink-muted">
                            Pool
                          </span>
                                            )}
                                        </div>
                                        <div className="text-[11px] text-ink-muted">{acc.ownerName}</div>
                                    </td>

                                    <td className="px-4 py-2.5">
                                        <StatusBadge tone="neutral">{acc.accountType}</StatusBadge>
                                    </td>

                                    <td className="hidden px-4 py-2.5 md:table-cell">
                                        <div className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-faint">
                                            <span>{shortId(acc.id)}</span>
                                            <CopyButton value={acc.id} />
                                        </div>
                                    </td>

                                    <td className="px-4 py-2.5 text-right text-sm font-medium">
                                        <Money
                                            amount={acc.balanceSnapshot}
                                            currency={acc.currency}
                                            className={acc.balanceSnapshot < 0 ? 'text-amber-800' : 'text-ink'}
                                        />
                                    </td>

                                    <td className="hidden px-4 py-2.5 text-right text-ink-muted sm:table-cell">
                                        <Money amount={acc.derivedBalance} currency={acc.currency} />
                                    </td>

                                    <td className="px-4 py-2.5 text-right">
                      <span
                          className={`font-mono text-[11px] tabular-money ${
                              hasDrift ? 'font-semibold text-rose-700' : 'text-emerald-800'
                          }`}
                      >
                        {acc.drift.toFixed(4)}
                      </span>
                                    </td>

                                    <td className="px-4 py-2.5 text-right">
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-faint transition group-hover:text-ink">
                        View
                        <ArrowUpRight className="h-3 w-3" />
                      </span>
                                    </td>
                                </tr>
                            );
                        })}

                        {accounts.length === 0 && (
                            <tr>
                                <td colSpan={7} className="px-4 py-8 text-center text-xs text-ink-faint">
                                    No accounts loaded from API.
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