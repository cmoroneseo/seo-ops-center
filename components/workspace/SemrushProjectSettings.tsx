'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { BarChart3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type State =
    | { status: 'loading' }
    | { status: 'read-only' }
    | { status: 'error'; error: string }
    | { status: 'ready'; projectId: string | null; accountConfigured: boolean };

export function SemrushProjectSettings({ clientId, organizationId }: { clientId: string; organizationId: string }) {
    const [state, setState] = useState<State>({ status: 'loading' });
    const [projectId, setProjectId] = useState('');
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        const query = new URLSearchParams({ client: clientId, team: organizationId });
        async function load() {
            try {
                const response = await fetch('/api/integrations/semrush?' + query, { signal: controller.signal, cache: 'no-store' });
                if (controller.signal.aborted) return;
                if (response.status === 403) {
                    setState({ status: 'read-only' });
                    return;
                }
                if (!response.ok) throw new Error();
                const config = await response.json();
                if (controller.signal.aborted) return;
                setState({ status: 'ready', projectId: config.projectId ?? null, accountConfigured: config.accountConfigured === true });
                setProjectId(config.projectId ?? '');
            } catch {
                if (!controller.signal.aborted) setState({ status: 'error', error: 'Could not load Semrush settings. Reload to try again.' });
            }
        }
        void load();
        return () => controller.abort();
    }, [clientId, organizationId]);

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (state.status !== 'ready' || saving || !/^[1-9]\d{0,15}$/.test(projectId.trim())) return;
        setSaving(true);
        setNotice(null);
        try {
            const response = await fetch('/api/integrations/semrush', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ client: clientId, team: organizationId, projectId: projectId.trim() }),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || typeof data?.projectId !== 'string') throw new Error(data?.error || 'Could not save the Semrush project.');
            setProjectId(data.projectId);
            setState(current => current.status === 'ready' ? { ...current, projectId: data.projectId } : current);
            setNotice({ tone: 'success', text: 'Semrush project saved. Open Position Tracking to load its campaigns.' });
        } catch (error) {
            setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not save the Semrush project.' });
        } finally {
            setSaving(false);
        }
    }

    return (
        <section id="semrush-position-tracking" aria-labelledby="semrush-project-title" className="scroll-mt-20 rounded-xl border border-border bg-card p-4 sm:p-5">
            <h3 id="semrush-project-title" className="flex items-center gap-2 text-sm font-semibold"><BarChart3 aria-hidden className="size-4 text-primary" />Semrush Position Tracking</h3>
            <p className="mt-2 text-sm text-muted-foreground">Link the client’s existing Semrush project. The report reads its tracking campaigns without creating or changing anything in Semrush.</p>
            {state.status === 'loading' && <p role="status" className="mt-3 text-sm">Loading project settings…</p>}
            {state.status === 'read-only' && <p className="mt-3 text-sm text-muted-foreground">Ask your integration manager to link this client’s Semrush project.</p>}
            {state.status === 'error' && <p role="alert" className="mt-3 text-sm text-destructive">{state.error}</p>}
            {state.status === 'ready' && (
                <>
                    {!state.accountConfigured && <p className="mt-3 rounded-md bg-muted p-3 text-sm">An administrator still needs to configure this organization’s server-side Semrush API access. No API key is needed in this form.</p>}
                    <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-2">
                        <div className="min-w-48 flex-1">
                            <label htmlFor="semrush-project-id" className="mb-1 block text-xs font-medium">Semrush project ID</label>
                            <Input id="semrush-project-id" value={projectId} onChange={event => setProjectId(event.target.value)}
                                inputMode="numeric" placeholder="e.g. 12345678" maxLength={16} pattern="[1-9][0-9]{0,15}" required disabled={saving} />
                        </div>
                        <Button type="submit" disabled={saving || !/^[1-9]\d{0,15}$/.test(projectId.trim()) || projectId.trim() === state.projectId}>
                            {saving ? 'Saving…' : 'Save project'}
                        </Button>
                    </form>
                    {notice && <p role={notice.tone === 'error' ? 'alert' : 'status'} className={notice.tone === 'error' ? 'mt-2 text-sm text-destructive' : 'mt-2 text-sm text-muted-foreground'}>{notice.text}</p>}
                </>
            )}
            <Link href={'/reports/position-tracking?client=' + encodeURIComponent(clientId)} className="mt-4 inline-block text-sm text-primary underline underline-offset-2">Open Position Tracking Report</Link>
        </section>
    );
}
