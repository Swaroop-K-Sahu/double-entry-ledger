import { useEffect, useState, type ReactNode } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { copyText, formatMoneyParts } from '../../lib/format';

export function Money({
                          amount,
                          currency = 'INR',
                          className = '',
                          mutedFraction = true,
                          signed = false,
                      }: {
    amount: number;
    currency?: string;
    className?: string;
    mutedFraction?: boolean;
    signed?: boolean;
}) {
    const { main, fraction, negative } = formatMoneyParts(amount, currency);
    const prefix = negative ? '−' : signed && amount > 0.000001 ? '+' : '';
    return (
        <span className={`font-mono tabular-money whitespace-nowrap ${className}`}>
      {prefix}
            {main}
            {fraction && (
                <span className={mutedFraction ? 'opacity-50' : ''}>{fraction}</span>
            )}
    </span>
    );
}

type BadgeTone = 'neutral' | 'ok' | 'warn' | 'bad' | 'info' | 'purple';

const BADGE_STYLES: Record<BadgeTone, string> = {
    neutral: 'border-line bg-subtle text-ink-muted',
    ok: 'border-emerald-200 bg-emerald-50/80 text-emerald-900',
    warn: 'border-amber-200 bg-amber-50/80 text-amber-900',
    bad: 'border-rose-200 bg-rose-50/80 text-rose-900',
    info: 'border-blue-200 bg-blue-50/80 text-blue-900',
    purple: 'border-violet-200 bg-violet-50/80 text-violet-900',
};

const DOT_STYLES: Record<BadgeTone, string> = {
    neutral: 'bg-ink-faint',
    ok: 'bg-emerald-700',
    warn: 'bg-amber-600',
    bad: 'bg-rose-700',
    info: 'bg-blue-700',
    purple: 'bg-violet-700',
};

export function StatusBadge({
                                tone = 'neutral',
                                dot = false,
                                children,
                            }: {
    tone?: BadgeTone;
    dot?: boolean;
    children: ReactNode;
}) {
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider whitespace-nowrap ${BADGE_STYLES[tone]}`}
        >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOT_STYLES[tone]}`} />}
            {children}
    </span>
    );
}

export function CopyButton({
                               value,
                               label,
                               className = '',
                           }: {
    value: string;
    label?: string;
    className?: string;
}) {
    const [copied, setCopied] = useState(false);

    async function onCopy(e: React.MouseEvent) {
        e.stopPropagation();
        const ok = await copyText(value);
        if (ok) {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
        }
    }

    return (
        <button
            type="button"
            onClick={onCopy}
            title={copied ? 'Copied' : `Copy ${value}`}
            className={`inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-[11px] text-ink-faint transition hover:bg-rail hover:text-ink ${className}`}
        >
            {copied ? (
                <Check className="h-3 w-3 text-emerald-700" />
            ) : (
                <Copy className="h-3 w-3" />
            )}
            {label && <span>{copied ? 'Copied' : label}</span>}
        </button>
    );
}

export function SlideOver({
                              open,
                              title,
                              subtitle,
                              onClose,
                              widthClass = 'max-w-lg',
                              children,
                          }: {
    open: boolean;
    title: string;
    subtitle?: string;
    onClose: () => void;
    widthClass?: string;
    children: ReactNode;
}) {
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    if (!open) return null;

    return (
        <div className="fixed inset-0 z-50 flex justify-end">
            <button
                type="button"
                aria-label="Close panel"
                onClick={onClose}
                className="fixed inset-0 cursor-pointer bg-ink/20 backdrop-blur-[1px]"
            />
            <aside
                className={`relative z-10 flex h-full w-full flex-col border-l border-line bg-surface shadow-xl ${widthClass}`}
            >
                <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
                    <div className="min-w-0">
                        <h2 className="truncate text-sm font-semibold text-ink">{title}</h2>
                        {subtitle && (
                            <p className="mt-0.5 truncate font-mono text-[11px] text-ink-faint">
                                {subtitle}
                            </p>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="cursor-pointer rounded-md p-1 text-ink-muted transition hover:bg-rail hover:text-ink"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
            </aside>
        </div>
    );
}