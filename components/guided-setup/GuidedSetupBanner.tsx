'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { saveGuidedSetupAction } from '@/lib/guided-setup/client';
import type { GuidedSetupData } from '@/lib/guided-setup/handlers';

type BannerState = {
    clientPath: string;
    progress: Pick<GuidedSetupData['progress'], 'done' | 'total'>;
    status: 'idle' | 'saving' | 'error';
};

export function GuidedSetupBanner({ clientId }: { clientId: string }) {
    const [banner, setBanner] = useState<BannerState | null>(null);
    const clientPath = encodeURIComponent(clientId);

    useEffect(() => {
        const controller = new AbortController();

        async function load() {
            try {
                const response = await fetch(`/api/clients/${clientPath}/guided-setup`, { signal: controller.signal });
                const data = response.ok ? await response.json() as GuidedSetupData : null;
                if (controller.signal.aborted) return;
                setBanner(data?.enabled && !data.dismissedAt
                    ? { clientPath, progress: data.progress, status: 'idle' }
                    : null);
            } catch {
                // The workspace remains usable if guided setup is unavailable.
                if (!controller.signal.aborted) setBanner(null);
            }
        }

        void load();
        return () => controller.abort();
    }, [clientPath]);

    async function dismiss(current: BannerState) {
        const saving: BannerState = { ...current, status: 'saving' };
        setBanner(saving);
        try {
            await saveGuidedSetupAction(clientId, { action: 'dismiss' });
            setBanner(previous => previous === saving ? null : previous);
        } catch {
            setBanner(previous => previous === saving ? { ...saving, status: 'error' } : previous);
        }
    }

    if (!banner || banner.clientPath !== clientPath || banner.progress.done === banner.progress.total) return null;
    const { progress, status } = banner;

    return (
        <section aria-label="Guided setup" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-card-foreground">
            <p className="text-sm font-semibold">Finish setup {progress.done} of {progress.total}</p>
            <div className="flex items-center gap-2">
                <Button asChild size="sm">
                    <Link href={`/workspace/${clientPath}/setup`}>Continue setup</Link>
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Dismiss setup banner"
                    disabled={status === 'saving'}
                    onClick={() => void dismiss(banner)}
                >
                    <X aria-hidden="true" />
                </Button>
            </div>
            {status === 'error' && <p role="alert" className="w-full text-sm text-destructive">Unable to dismiss the setup banner. Try again.</p>}
        </section>
    );
}
