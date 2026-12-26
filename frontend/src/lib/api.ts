import type {
    AccountSummary,
    ApiResult,
    JournalEntryDetail,
    OutboxEvent,
    PagedLedgerResponse,
    ProblemDetailError,
    ReconciliationReport,
    ReversalResponse,
    TransferRequest,
    TransferResponse,
} from '../types/ledger';

export const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8080').replace(
    /\/+$/,
    '',
);

async function request<T>(
    path: string,
    init?: RequestInit,
    metaBody?: unknown,
): Promise<ApiResult<T>> {
    const method = init?.method ?? 'GET';
    const headers: Record<string, string> = {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...((init?.headers as Record<string, string>) ?? {}),
    };

    const started = performance.now();
    try {
        const res = await fetch(`${API_BASE}${path}`, {
            ...init,
            headers,
        });
        const durationMs = Math.round(performance.now() - started);
        const replayedHeader = res.headers.get('X-Idempotent-Replay') === 'true';

        const text = await res.text();
        const json = text ? JSON.parse(text) : undefined;

        if (!res.ok) {
            const error: ProblemDetailError = json ?? {
                title: res.statusText || 'Request Failed',
                status: res.status,
                detail: `HTTP ${res.status}`,
            };
            return {
                ok: false,
                status: res.status,
                error,
                replayedHeader,
                durationMs,
                requestMethod: method,
                requestPath: path,
                requestHeaders: headers,
                requestBody: metaBody,
            };
        }

        return {
            ok: true,
            status: res.status,
            data: json as T,
            replayedHeader,
            durationMs,
            requestMethod: method,
            requestPath: path,
            requestHeaders: headers,
            requestBody: metaBody,
        };
    } catch (err) {
        const durationMs = Math.round(performance.now() - started);
        return {
            ok: false,
            status: 0,
            replayedHeader: false,
            durationMs,
            requestMethod: method,
            requestPath: path,
            requestHeaders: headers,
            requestBody: metaBody,
            error: {
                title: 'Network Error',
                status: 0,
                detail: err instanceof Error ? err.message : 'Unable to reach ledger API',
            },
        };
    }
}

export const ledgerApi = {
    getAccounts: () => request<AccountSummary[]>('/api/v1/accounts'),
    getAccountLedger: (accountId: string, page = 0, size = 15) =>
        request<PagedLedgerResponse>(`/api/v1/accounts/${accountId}/ledger?page=${page}&size=${size}`),
    getJournal: (limit = 25) => request<JournalEntryDetail[]>(`/api/v1/journal?limit=${limit}`),
    getOutbox: () => request<OutboxEvent[]>('/api/v1/outbox'),
    getLatestReconciliation: () => request<ReconciliationReport>('/api/v1/reconciliation/latest'),
    runReconciliation: () =>
        request<ReconciliationReport>('/api/v1/reconciliation/run', { method: 'POST' }),
    submitTransfer: (idempotencyKey: string, payload: TransferRequest) =>
        request<TransferResponse>(
            '/api/v1/transfers',
            {
                method: 'POST',
                headers: { 'Idempotency-Key': idempotencyKey },
                body: JSON.stringify(payload),
            },
            payload,
        ),
    reverseTransfer: (entryId: string, idempotencyKey: string, reason: string) =>
        request<ReversalResponse>(
            `/api/v1/transfers/${entryId}/reverse`,
            {
                method: 'POST',
                headers: { 'Idempotency-Key': idempotencyKey },
                body: JSON.stringify({ reason }),
            },
            { reason },
        ),
};