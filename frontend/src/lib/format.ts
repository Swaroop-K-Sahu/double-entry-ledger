export function formatMoney(amount: number, currency = 'INR'): string {
    return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
    }).format(amount);
}

export function formatMoneyParts(
    amount: number,
    currency = 'INR',
): { main: string; fraction: string; negative: boolean } {
    const formatter = new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
    });
    const parts = formatter.formatToParts(Math.abs(amount));
    const decIdx = parts.findIndex((p) => p.type === 'decimal');
    const main =
        decIdx === -1
            ? parts.map((p) => p.value).join('')
            : parts
                .slice(0, decIdx)
                .map((p) => p.value)
                .join('');
    const fraction =
        decIdx === -1
            ? ''
            : parts
                .slice(decIdx)
                .map((p) => p.value)
                .join('');
    return { main, fraction, negative: amount < -0.000001 };
}

export function shortId(id: string): string {
    return id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

export function formatTime(iso: string): string {
    return new Date(iso).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    });
}

export function formatDateTime(iso: string): string {
    return new Date(iso).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    });
}

export function formatLagMs(createdAt: string, publishedAt: string | null): string {
    if (!publishedAt) return '—';
    const diff = Math.max(0, new Date(publishedAt).getTime() - new Date(createdAt).getTime());
    if (diff < 1000) return `${diff} ms`;
    return `${(diff / 1000).toFixed(2)} s`;
}

export function generateKey(prefix = 'tx'): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `${prefix}-${crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function copyText(value: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(value);
        return true;
    } catch {
        return false;
    }
}