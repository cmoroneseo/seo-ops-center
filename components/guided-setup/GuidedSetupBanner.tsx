'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { GuidedSetupData } from '@/lib/guided-setup/handlers';

export function GuidedSetupBanner({ clientId }: { clientId: string }) {
    const [progress, setProgress] = useState<Pick<GuidedSetupData['progress'], 'done' | 'total'> | null>(null);
    const clientPath = encodeURIComponent(clientId);

    useEffect(() => {
        const controller = new AbortController();

        async function load() {
            try {
                const response = await fetch(`/api/clients/${clientPath}/guided-setup`, { signal: controller.signal });
                if (!response.ok) return;
                const data = await response.json() as GuidedSetupData;
                if (!controller.signal.aborted && data.enabled) setProgress(data.progress);
            } catch {
                // The workspace remains usable if guided setup is unavailable.
            }
        }

        void load();
        return () => controller.abort();
    }, [clientPath]);

    if (!progress || progress.done === progress.total) return null;

    return (
        <section aria-label="Guided setup" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-card-foreground">
            <p className="text-sm font-semibold">Finish setup {progress.done} of {progress.total}</p>
            <div className="flex items-center gap-2">
                <Button asChild size="sm">
                    <Link href={`/workspace/${clientPath}/setup`}>Continue setup</Link>
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss setup banner" onClick={() => setProgress(null)}>
                    <X aria-hidden="true" />
                </Button>
            </div>
        </section>
    );
}
