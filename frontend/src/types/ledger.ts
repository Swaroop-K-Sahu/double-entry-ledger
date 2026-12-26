export interface AccountSummary {
    id: string;
    accountCode: string;
    ownerName: string;
    accountType: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
    currency: string;
    balanceSnapshot: number;
    derivedBalance: number;
    drift: number;
    allowNegative: boolean;
}

export interface LedgerLineResponse {
    id: string;
    journalEntryId: string;
    accountId: string;
    direction: 'DEBIT' | 'CREDIT';
    amount: number;
    createdAt: string;
}

export interface PagedLedgerResponse {
    items: LedgerLineResponse[];
    page: number;
    size: number;
    totalElements: number;
    totalPages: number;
}

export interface TransferRequest {
    sourceAccountId: string;
    destinationAccountId: string;
    amount: number;
    currency: string;
    referenceNote: string;
}

export interface TransferResponse {
    journalEntryId: string;
    idempotencyKey: string;
    sourceAccountId: string;
    destinationAccountId: string;
    amount: number;
    currency: string;
    sourceBalanceAfter: number;
    destinationBalanceAfter: number;
    status: string;
    createdAt: string;
    replayed: boolean;
}

export interface ReversalResponse {
    reversalEntryId: string;
    originalEntryId: string;
    idempotencyKey: string;
    amount: number;
    currency: string;
    status: string;
    createdAt: string;
    replayed: boolean;
}

export interface JournalLineDetail {
    lineId: string;
    accountId: string;
    accountCode: string;
    direction: 'DEBIT' | 'CREDIT';
    amount: number;
}

export interface JournalEntryDetail {
    id: string;
    idempotencyKey: string;
    currency: string;
    referenceNote: string | null;
    status: 'POSTED' | 'REVERSED';
    reversalOfId: string | null;
    outboxStatus: 'PENDING' | 'PUBLISHED' | 'FAILED' | null;
    createdAt: string;
    lines: JournalLineDetail[];
}

export interface OutboxEvent {
    id: string;
    aggregateId: string;
    eventType: string;
    topic: string;
    status: 'PENDING' | 'PUBLISHED' | 'FAILED';
    retryCount: number;
    createdAt: string;
    publishedAt: string | null;
}

export interface CurrencyBalanceCheck {
    currency: string;
    totalDebits: number;
    totalCredits: number;
    netDelta: number;
    balanced: boolean;
}

export interface AccountDriftDetail {
    accountId: string;
    accountCode: string;
    accountType: string;
    currency: string;
    balanceSnapshot: number;
    derivedBalance: number;
    drift: number;
}

export interface ReconciliationReport {
    checkedAt: string;
    status: 'MATCHED' | 'DRIFT_DETECTED';
    globalZeroSumBalanced: boolean;
    currencyChecks: CurrencyBalanceCheck[];
    unbalancedJournalEntryIds: string[];
    driftedAccounts: AccountDriftDetail[];
    totalAccountsChecked: number;
    pendingOutboxCount: number;
    failedOutboxCount: number;
}

export interface LiveLedgerEvent {
    eventId: string;
    eventType: string;
    journalEntryId: string;
    amount: number;
    currency: string;
    note: string | null;
    occurredAt: string;
    partition: number;
    offset: number;
}

export interface ProblemDetailError {
    type?: string;
    title?: string;
    status?: number;
    detail?: string;
}

export interface ApiResult<T> {
    ok: boolean;
    status: number;
    data?: T;
    error?: ProblemDetailError;
    replayedHeader: boolean;
    durationMs: number;
    requestMethod?: string;
    requestPath?: string;
    requestHeaders?: Record<string, string>;
    requestBody?: unknown;
}