import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../lib/api';
import type { LiveLedgerEvent } from '../types/ledger';

export type StreamStatus = 'connecting' | 'connected' | 'reconnecting';

export function useLedgerStream(onEventReceived: () => void) {
    const [status, setStatus] = useState<StreamStatus>('connecting');
    const [events, setEvents] = useState<LiveLedgerEvent[]>([]);
    const callbackRef = useRef(onEventReceived);
    const timerRef = useRef<number | null>(null);

    useEffect(() => {
        callbackRef.current = onEventReceived;
    }, [onEventReceived]);

    useEffect(() => {
        const es = new EventSource(`${API_BASE}/api/v1/stream/events`);

        const handleConnected = () => setStatus('connected');

        const handleLedgerEvent = (msg: MessageEvent<string>) => {
            try {
                const parsed = JSON.parse(msg.data) as LiveLedgerEvent;
                setEvents((prev) => {
                    // Deduplicate client-side on reconnect if browser replays Last-Event-ID
                    if (prev.some((e) => e.eventId === parsed.eventId)) {
                        return prev;
                    }
                    return [parsed, ...prev].slice(0, 30);
                });
                setStatus('connected');

                // Debounce burst updates (e.g., 50 concurrent arena transfers)
                if (timerRef.current !== null) {
                    window.clearTimeout(timerRef.current);
                }
                timerRef.current = window.setTimeout(() => {
                    callbackRef.current();
                }, 250);
            } catch {
                // Ignore malformed payloads
            }
        };

        es.addEventListener('connected', handleConnected);
        es.addEventListener('ledger-event', handleLedgerEvent as EventListener);
        es.onerror = () => setStatus('reconnecting');

        return () => {
            if (timerRef.current !== null) {
                window.clearTimeout(timerRef.current);
            }
            es.removeEventListener('connected', handleConnected);
            es.removeEventListener('ledger-event', handleLedgerEvent as EventListener);
            es.close();
        };
    }, []);

    const clearEvents = () => setEvents([]);

    return { status, events, clearEvents };
}