'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AiSearchCardModel } from '@/lib/gsc/ai-card';
import { AiSearchCard } from './AiSearchCard';

const AiSearchEnabled = createContext(false);
export function AiSearchProvider({ value, children }: { value: boolean; children: ReactNode }) {
    return <AiSearchEnabled.Provider value={value}>{children}</AiSearchEnabled.Provider>;
}

export function ClientAiSearchCard({ clientId }: { clientId: string }) {
    return useContext(AiSearchEnabled) ? <LoadedAiSearchCard key={clientId} clientId={clientId} /> : null;
}

function LoadedAiSearchCard({ clientId }: { clientId: string }) {
    const [model, setModel] = useState<AiSearchCardModel>({ state: 'loading' });
    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const response = await fetch(`/api/integrations/google/gsc/ai-search?clientId=${encodeURIComponent(clientId)}`, {
                    signal: controller.signal,
                });
                if (!response.ok) throw new Error('AI Search is unavailable');
                const data: AiSearchCardModel = await response.json();
                if (!controller.signal.aborted) setModel(data);
            } catch {
                if (!controller.signal.aborted) setModel({ state: 'error' });
            }
        }
        void load();
        return () => controller.abort();
    }, [clientId]);
    return <AiSearchCard model={model} />;
}
