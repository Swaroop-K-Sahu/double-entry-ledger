import { useCallback, useEffect, useState, type ComponentType } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  Layers,
  LayoutGrid,
  Menu,
  Radio,
  RefreshCw,
  X,
} from 'lucide-react';
import { AccountsSheet } from './components/AccountsSheet';
import { ConcurrencyProfiler } from './components/ConcurrencyProfiler';
import {
  AccountStatementDrawer,
  EventStreamDock,
  ReconciliationDrawer,
} from './components/InspectorDrawers';
import { JournalTable, OutboxTable } from './components/JournalLedger';
import { TransferComposer } from './components/TransferComposer';
import { Money, StatusBadge } from './components/ui/Primitives';
import { useLedgerStream } from './hooks/useLedgerStream';
import { API_BASE, ledgerApi } from './lib/api';
import { formatTime, generateKey } from './lib/format';
import type {
  AccountSummary,
  JournalEntryDetail,
  OutboxEvent,
  ReconciliationReport,
} from './types/ledger';

type ViewId = 'overview' | 'transfer' | 'load-test' | 'journal' | 'outbox';

const NAV_ITEMS: {
  id: ViewId;
  label: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
}[] = [
  { id: 'overview', label: 'Overview', description: 'Accounts & workbench', icon: LayoutGrid },
  {
    id: 'transfer',
    label: 'Post Transfer',
    description: 'Idempotency & wire view',
    icon: ArrowLeftRight,
  },
  { id: 'load-test', label: 'Load Test', description: '50× row-lock profiler', icon: Activity },
  { id: 'journal', label: 'General Ledger', description: 'Paired T-account log', icon: BookOpen },
  { id: 'outbox', label: 'Outbox Queue', description: 'Kafka relay status', icon: Layers },
];

function fetchDashboardData() {
  return Promise.all([
    ledgerApi.getAccounts(),
    ledgerApi.getJournal(50),
    ledgerApi.getOutbox(),
    ledgerApi.getLatestReconciliation(),
  ]).then(([accRes, journalRes, outboxRes, reconRes]) => ({
    accRes,
    journalRes,
    outboxRes,
    reconRes,
  }));
}

export default function App() {
  const [activeView, setActiveView] = useState<ViewId>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntryDetail[]>([]);
  const [outboxEvents, setOutboxEvents] = useState<OutboxEvent[]>([]);
  const [reconciliation, setReconciliation] = useState<ReconciliationReport | null>(null);

  const [loading, setLoading] = useState(true);
  const [reconciling, setReconciling] = useState(false);
  const [reversingId, setReversingId] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [streamOpen, setStreamOpen] = useState(false);
  const [reconOpen, setReconOpen] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<AccountSummary | null>(null);

  const refreshAll = useCallback(async () => {
    const { accRes, journalRes, outboxRes, reconRes } = await fetchDashboardData();

    if (accRes.ok && accRes.data) {
      setAccounts(accRes.data);
      setGlobalError(null);
    } else {
      setGlobalError(
          accRes.error?.detail ??
          `Cannot reach backend at ${API_BASE}. Make sure Spring Boot is running on port 8080.`,
      );
    }
    if (journalRes.ok && journalRes.data) setJournalEntries(journalRes.data);
    if (outboxRes.ok && outboxRes.data) setOutboxEvents(outboxRes.data);
    if (reconRes.ok && reconRes.data) setReconciliation(reconRes.data);
    setLoading(false);
  }, []);

  const { status: streamStatus, events: liveEvents, clearEvents } = useLedgerStream(refreshAll);

  useEffect(() => {
    let cancelled = false;
    fetchDashboardData().then(({ accRes, journalRes, outboxRes, reconRes }) => {
      if (cancelled) return;

      if (accRes.ok && accRes.data) {
        setAccounts(accRes.data);
        setGlobalError(null);
      } else {
        setGlobalError(
            accRes.error?.detail ??
            `Cannot reach backend at ${API_BASE}. Make sure Spring Boot is running on port 8080.`,
        );
      }
      if (journalRes.ok && journalRes.data) setJournalEntries(journalRes.data);
      if (outboxRes.ok && outboxRes.data) setOutboxEvents(outboxRes.data);
      if (reconRes.ok && reconRes.data) setReconciliation(reconRes.data);
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleRunReconciliation() {
    setReconciling(true);
    const res = await ledgerApi.runReconciliation();
    if (res.ok && res.data) {
      setReconciliation(res.data);
    }
    await refreshAll();
    setReconciling(false);
  }

  async function handleReverseEntry(entryId: string) {
    setReversingId(entryId);
    const res = await ledgerApi.reverseTransfer(
        entryId,
        generateKey('rev'),
        'Reversed from Demo UI',
    );
    if (!res.ok) {
      setGlobalError(res.error?.detail ?? 'Failed to reverse journal entry');
    } else {
      setGlobalError(null);
    }
    await refreshAll();
    setReversingId(null);
  }

  function navigate(view: ViewId) {
    setActiveView(view);
    setMobileNavOpen(false);
  }

  const matched = reconciliation?.status === 'MATCHED';
  const currentMeta = NAV_ITEMS.find((n) => n.id === activeView) ?? NAV_ITEMS[0];
  const latestLive = liveEvents[0] ?? null;

  const sidebarContent = (
      <div className="flex h-full flex-col">
        {/* Minimal geometric double-entry brand mark */}
        <div className="flex h-13 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2.5">
            <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                className="shrink-0 text-ink"
                aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="1.75" />
              <line x1="12" y1="4" x2="12" y2="20" stroke="currentColor" strokeWidth="1.5" />
              <line x1="6.5" y1="9" x2="9.5" y2="9" stroke="currentColor" strokeWidth="1.5" />
              <line x1="6.5" y1="13" x2="9.5" y2="13" stroke="currentColor" strokeWidth="1.5" />
              <line x1="14.5" y1="9" x2="17.5" y2="9" stroke="currentColor" strokeWidth="1.5" />
              <line x1="14.5" y1="15" x2="17.5" y2="15" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            <div>
              <div className="text-[13px] font-semibold tracking-tight text-ink leading-none">
                Ledger Workbench
              </div>
              <div className="mt-1 font-mono text-[9.5px] uppercase tracking-wider text-ink-faint leading-none">
                Local · PG 18 · Kafka 4.4
              </div>
            </div>
          </div>

          <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="cursor-pointer rounded p-1 text-ink-muted hover:bg-surface lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-0.5 p-2.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
                <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition ${
                        active
                            ? 'bg-surface font-medium text-ink shadow-xs ring-1 ring-line'
                            : 'text-ink-muted hover:bg-surface/60 hover:text-ink'
                    }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-ink' : 'text-ink-faint'}`} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] leading-tight">{item.label}</div>
                  </div>
                  {item.id === 'outbox' && (reconciliation?.pendingOutboxCount ?? 0) > 0 && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-900">
                  {reconciliation?.pendingOutboxCount}
                </span>
                  )}
                </button>
            );
          })}
        </nav>

        {/* Bottom runtime status summary */}
        <div className="space-y-2 border-t border-line p-3">
          <button
              type="button"
              onClick={() => {
                setReconOpen(true);
                setMobileNavOpen(false);
              }}
              className="flex w-full cursor-pointer items-center justify-between rounded-md border border-line bg-surface px-2.5 py-2 text-left transition hover:border-line-strong"
          >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink">
            {reconciliation === null ? (
                <span className="h-2 w-2 rounded-full bg-ink-faint" />
            ) : matched ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
            ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-rose-700" />
            )}
            {reconciliation === null ? 'Audit pending' : matched ? 'Reconciled' : 'Drift alert'}
          </span>
            <span className="font-mono text-[10px] text-ink-faint">Inspect</span>
          </button>

          <div className="px-1 font-mono text-[10px] text-ink-faint leading-relaxed">
            Java 25 · Spring Boot 4.2.1 · Valkey 9
          </div>
        </div>
      </div>
  );

  return (
      <div className="flex min-h-screen bg-canvas text-ink">
        {/* Desktop Rail */}
        <aside className="hidden w-58 shrink-0 border-r border-line bg-rail lg:fixed lg:inset-y-0 lg:left-0 lg:block">
          {sidebarContent}
        </aside>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
            <div className="fixed inset-0 z-50 flex lg:hidden">
              <button
                  type="button"
                  aria-label="Close navigation"
                  onClick={() => setMobileNavOpen(false)}
                  className="fixed inset-0 bg-ink/25"
              />
              <aside className="relative z-10 h-full w-64 border-r border-line bg-rail shadow-xl">
                {sidebarContent}
              </aside>
            </div>
        )}

        {/* Main Content Area */}
        <div className="flex min-w-0 flex-1 flex-col lg:pl-58">
          <header className="sticky top-0 z-30 flex h-13 items-center justify-between gap-3 border-b border-line bg-canvas/90 px-4 backdrop-blur sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  className="cursor-pointer rounded p-1 text-ink-muted hover:bg-rail lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex min-w-0 items-baseline gap-2.5">
                <h1 className="truncate text-sm font-semibold text-ink">{currentMeta.label}</h1>
                <span className="hidden text-xs text-ink-faint sm:inline">
                {currentMeta.description}
              </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                  type="button"
                  onClick={() => setReconOpen(true)}
                  className="hidden cursor-pointer items-center gap-1.5 rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink transition hover:border-line-strong sm:inline-flex"
              >
              <span
                  className={`h-1.5 w-1.5 rounded-full ${
                      reconciliation === null
                          ? 'bg-ink-faint'
                          : matched
                              ? 'bg-emerald-700'
                              : 'bg-rose-700'
                  }`}
              />
                {reconciliation ? `Audit: ${reconciliation.status}` : 'Audit'}
              </button>

              <button
                  type="button"
                  onClick={() => setStreamOpen(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink transition hover:border-line-strong"
              >
                <Radio
                    className={`h-3.5 w-3.5 ${
                        streamStatus === 'connected' ? 'text-emerald-700' : 'text-amber-600'
                    }`}
                />
                <span>Events</span>
                {liveEvents.length > 0 && (
                    <span className="rounded bg-rail px-1 font-mono text-[10px] text-ink">
                  {liveEvents.length}
                </span>
                )}
              </button>

              <button
                  type="button"
                  onClick={refreshAll}
                  title="Refresh data"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink transition hover:border-line-strong"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1360px] flex-1 space-y-5 px-4 py-5 sm:px-6">
            {globalError && (
                <div className="flex items-start justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-900">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700" />
                    <span>{globalError}</span>
                  </div>
                  <button
                      type="button"
                      onClick={() => setGlobalError(null)}
                      className="cursor-pointer text-rose-700 hover:text-rose-900"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
            )}

            {activeView === 'overview' && (
                <div className="space-y-5">
                  {/* Compact live Kafka ticker line */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface px-3.5 py-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <StatusBadge
                          dot
                          tone={
                            streamStatus === 'connected'
                                ? 'ok'
                                : streamStatus === 'reconnecting'
                                    ? 'warn'
                                    : 'neutral'
                          }
                      >
                        SSE {streamStatus}
                      </StatusBadge>
                      {latestLive ? (
                          <div className="truncate font-mono text-[11px] text-ink-muted">
                            Latest: <span className="font-medium text-ink">{latestLive.eventType}</span>{' '}
                            · <Money amount={latestLive.amount} currency={latestLive.currency} /> · p
                            {latestLive.partition}:#{latestLive.offset} ·{' '}
                            {formatTime(latestLive.occurredAt)}
                          </div>
                      ) : (
                          <span className="truncate text-[11px] text-ink-faint">
                      Listening on <code className="font-mono">ledger.transfers.completed</code> —
                      no events received in this session yet.
                    </span>
                      )}
                    </div>
                    <button
                        type="button"
                        onClick={() => setStreamOpen(true)}
                        className="cursor-pointer text-[11px] font-medium text-ink-muted hover:text-ink"
                    >
                      Open event inspector →
                    </button>
                  </div>

                  <AccountsSheet
                      accounts={accounts}
                      reconciliation={reconciliation}
                      journalCount={journalEntries.length}
                      onSelectAccount={setSelectedAccount}
                      onOpenReconciliation={() => setReconOpen(true)}
                  />

                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                    <div className="xl:col-span-7">
                      <TransferComposer
                          accounts={accounts}
                          onTransferComplete={refreshAll}
                          layout="stacked"
                      />
                    </div>
                    <div className="xl:col-span-5">
                      <ConcurrencyProfiler accounts={accounts} onArenaComplete={refreshAll} />
                    </div>
                  </div>

                  <JournalTable
                      entries={journalEntries}
                      reversingId={reversingId}
                      onReverseEntry={handleReverseEntry}
                      compact
                      onViewAll={() => navigate('journal')}
                  />
                </div>
            )}

            {activeView === 'transfer' && (
                <TransferComposer
                    accounts={accounts}
                    onTransferComplete={refreshAll}
                    layout="split"
                />
            )}

            {activeView === 'load-test' && (
                <ConcurrencyProfiler
                    accounts={accounts}
                    onArenaComplete={refreshAll}
                    expanded
                />
            )}

            {activeView === 'journal' && (
                <JournalTable
                    entries={journalEntries}
                    reversingId={reversingId}
                    onReverseEntry={handleReverseEntry}
                />
            )}

            {activeView === 'outbox' && <OutboxTable events={outboxEvents} />}
          </main>
        </div>

        {/* Operational Slide-Over Drawers */}
        <EventStreamDock
            open={streamOpen}
            onClose={() => setStreamOpen(false)}
            status={streamStatus}
            events={liveEvents}
            onClear={clearEvents}
        />

        <ReconciliationDrawer
            open={reconOpen}
            onClose={() => setReconOpen(false)}
            report={reconciliation}
            running={reconciling}
            onRunNow={handleRunReconciliation}
        />

        <AccountStatementDrawer
            account={selectedAccount}
            onClose={() => setSelectedAccount(null)}
        />
      </div>
  );
}