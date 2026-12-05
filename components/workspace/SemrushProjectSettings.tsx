'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { BarChart3, Check, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { SemrushProject } from '@/lib/reports/position-tracking-semrush-provider';
import { parseSemrushProjectId } from '@/lib/reports/semrush-settings';

type State =
    | { status: 'loading' }
    | { status: 'read-only' }
    | { status: 'error'; error: string }
    | { status: 'ready'; projectId: string | null; accountConfigured: boolean; projects: SemrushProject[] };

export function SemrushProjectSettings({ clientId, organizationId }: { clientId: string; organizationId: string }) {
    const [state, setState] = useState<State>({ status: 'loading' });
    const [draft, setDraft] = useState<string | null>(null);
    const [projectPickerOpen, setProjectPickerOpen] = useState(false);
    const projectId = draft ?? (state.status === 'ready' ? state.projectId ?? '' : '');
    const validProjectId = parseSemrushProjectId(projectId);
    const projects = state.status === 'ready' ? state.projects : [];
    const selectedProject = projects.find(project => project.id === projectId);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        const query = new URLSearchParams({ client: clientId, team: organizationId });
        async function load() {
            try {
                const options = { signal: controller.signal, cache: 'no-store' } as const;
                const projectsQuery = new URLSearchParams(query);
                projectsQuery.set('list', 'projects');
                const projectsRequest = fetch('/api/integrations/semrush?' + projectsQuery, options)
                    .then(async response => {
                        if (!response.ok) return [];
                        const body = await response.json();
                        return Array.isArray(body?.projects) ? body.projects as SemrushProject[] : [];
                    })
                    .catch((): SemrushProject[] => []);
                const response = await fetch('/api/integrations/semrush?' + query, options);
                if (controller.signal.aborted) return;
                if (response.status === 403) {
                    setState({ status: 'read-only' });
                    return;
                }
                if (!response.ok) throw new Error();
                const [config, projects] = await Promise.all([response.json(), projectsRequest]);
                if (controller.signal.aborted) return;
                setState({ status: 'ready', projectId: config.projectId ?? null, accountConfigured: config.accountConfigured === true, projects });
            } catch {
                if (!controller.signal.aborted) setState({ status: 'error', error: 'Could not load Semrush settings. Refresh this page to try again.' });
            }
        }
        void load();
        return () => controller.abort();
    }, [clientId, organizationId]);

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (state.status !== 'ready' || saving || !validProjectId) return;
        setSaving(true);
        setNotice(null);
        try {
            const response = await fetch('/api/integrations/semrush', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ client: clientId, team: organizationId, projectId: validProjectId }),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || typeof data?.projectId !== 'string') throw new Error(data?.error || 'Could not save the Semrush connection.');
            setDraft(null);
            setState(current => current.status === 'ready' ? { ...current, projectId: data.projectId } : current);
            setNotice({ tone: 'success', text: 'Semrush project linked. Open Position Tracking to see its rankings.' });
        } catch (error) {
            setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Could not save the Semrush connection.' });
        } finally {
            setSaving(false);
        }
    }

    return (
        <section id="semrush-position-tracking" aria-labelledby="semrush-project-title" className="scroll-mt-20 rounded-xl border border-border bg-card p-4 sm:p-5">
            <h3 id="semrush-project-title" className="flex items-center gap-2 text-sm font-semibold"><BarChart3 aria-hidden className="size-4 text-primary" />Semrush Position Tracking</h3>
            <p className="mt-2 text-sm text-muted-foreground">Link this client’s Semrush project to see its keyword rankings in the report.</p>
            {state.status === 'loading' && <p role="status" className="mt-3 text-sm">Loading project settings…</p>}
            {state.status === 'read-only' && <p className="mt-3 text-sm text-muted-foreground">Ask an admin to link this client’s Semrush project.</p>}
            {state.status === 'error' && <p role="alert" className="mt-3 text-sm text-destructive">{state.error}</p>}
            {state.status === 'ready' && (
                <>
                    {!state.accountConfigured && <p className="mt-3 rounded-md bg-muted p-3 text-sm">An admin needs to connect Semrush for your organization before rankings can load.</p>}
                    <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-2">
                        <div className="min-w-48 flex-1">
                            <label htmlFor="semrush-project-id" className="mb-1 block text-xs font-medium">Semrush project</label>
                            {projects.length ? (
                                <Popover open={projectPickerOpen} onOpenChange={setProjectPickerOpen}>
                                    <PopoverTrigger asChild>
                                        <Button id="semrush-project-id" type="button" variant="outline" disabled={saving} className="w-full justify-between">
                                            <span className="truncate">{selectedProject?.name ?? (projectId ? `Project ${projectId}` : 'Choose a project')}</span>
                                            <ChevronDown aria-hidden />
                                        </Button>
                                    </PopoverTrigger>
                                    <PopoverContent align="start" aria-label="Semrush projects" className="w-96 max-w-[calc(100vw-2rem)] p-0">
                                        <Command>
                                            <CommandInput aria-label="Search projects" placeholder="Search by name or domain" />
                                            <CommandList className="p-1">
                                                <CommandEmpty>No matching projects.</CommandEmpty>
                                                {projects.map(project => (
                                                    <CommandItem key={project.id} value={project.id} keywords={[project.name, project.domain]}
                                                        aria-label={`${project.name}, ${project.domain}${project.hasPositionTracking ? ', Position Tracking' : ''}${projectId === project.id ? ', linked selection' : ''}`}
                                                        onSelect={() => {
                                                            setDraft(project.id);
                                                            setProjectPickerOpen(false);
                                                        }}>
                                                        <Check aria-hidden className={projectId === project.id ? 'opacity-100' : 'opacity-0'} />
                                                        <span className="min-w-0 flex-1">
                                                            <span className="block truncate">{project.name}</span>
                                                            <span className="block truncate text-xs text-muted-foreground">{project.domain}</span>
                                                        </span>
                                                        {project.hasPositionTracking && <Badge variant="secondary" className="text-[10px]">Position Tracking</Badge>}
                                                    </CommandItem>
                                                ))}
                                            </CommandList>
                                        </Command>
                                    </PopoverContent>
                                </Popover>
                            ) : (
                                <Input id="semrush-project-id" value={projectId} onChange={event => setDraft(event.target.value)}
                                    inputMode="numeric" placeholder="Example: 12345678" maxLength={16} pattern="[1-9][0-9]{0,15}" required disabled={saving} />
                            )}
                        </div>
                        <Button type="submit" disabled={saving || !validProjectId || validProjectId === state.projectId}>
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
