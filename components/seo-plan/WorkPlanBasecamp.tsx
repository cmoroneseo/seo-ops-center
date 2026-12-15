'use client';

import { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { BasecampImportModal } from '@/components/workspace/BasecampImportModal';
import { getClientBasecampConfig } from '@/lib/supabase/tasks';
import { parseBasecampTodoInput } from '@/lib/basecamp/todo-input';
import type { StageListTask } from '@/lib/seo-plan/stage-list';

type Mode = 'choose' | 'paste' | 'browse' | 'link';

export function WorkPlanBasecamp({ clientId, organizationId, tasks, reload, connectedProjectId }: {
    clientId: string;
    organizationId: string;
    tasks: readonly StageListTask[];
    reload: () => void;
    /** Skip the project lookup when the authorized Basecamp project id is already known. */
    connectedProjectId?: string;
}) {
    const [mode, setMode] = useState<Mode | null>(null);
    const importButton = useRef<HTMLButtonElement>(null);
    const [url, setUrl] = useState('');
    const [taskId, setTaskId] = useState('');
    const [projectId, setProjectId] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const parsed = parseBasecampTodoInput(url);
    const eligible = tasks.filter(task => !task.basecamp && !task.parentTaskId && !task.excluded && /^[a-f0-9-]{36}$/i.test(task.id));

    async function choose(next: Mode) {
        if (connectedProjectId) {
            setProjectId(connectedProjectId);
            setMessage('');
            setMode(next);
            return;
        }
        setBusy(true);
        try {
            const config = await getClientBasecampConfig(clientId);
            if (!config) throw new Error('Connect a Basecamp project in client Integrations first.');
            setProjectId(String(config.projectId));
            setMessage('');
            setMode(next);
        } catch (error) {
            setMessage(error instanceof Error ? error.message : 'Could not load the project.');
        } finally { setBusy(false); }
    }

    async function submit() {
        if (!parsed || parsed.projectId !== projectId || busy) return;
        setBusy(true);
        try {
            const link = mode === 'link';
            const response = await fetch('/api/integrations/basecamp/' + (link ? 'link' : 'import-tasks'), {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(link ? { taskId, basecampTodoId: url } : {
                    organizationId, clientId, tasks: [{ basecampProjectId: projectId, basecampTodoId: parsed.todoId }],
                }),
            });
            const result = await response.json();
            if (!response.ok || result.errors?.length) throw new Error(result.error || result.errors?.[0] || 'Could not save the task.');
            setMessage(link ? 'Task linked to Basecamp.' : result.imported ? 'Basecamp task imported.' : 'Task already imported.');
            setMode(null);
            reload();
        } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save the task.'); }
        finally { setBusy(false); }
    }

    const description = mode === 'link'
        ? 'Choose an unlinked task and paste its Basecamp to-do URL.'
        : mode === 'choose'
            ? 'Paste a Basecamp URL, browse the project, or link a task that is already in SEO Ops.'
            : 'Paste a to-do URL from this client’s Basecamp project.';

    return <>
        <button type="button" ref={importButton} className="rounded-lg border bg-card px-3 py-1.5 text-foreground" onClick={() => { setMode('choose'); setUrl(''); setTaskId(''); setMessage(''); }}>Import from Basecamp</button>
        {!mode && message && <span role="status">{message}</span>}
        <Dialog open={!!mode && mode !== 'browse'} onOpenChange={open => { if (!open && !busy) setMode(null); }}>
            <DialogContent data-work-plan-basecamp="">
                <DialogTitle>{mode === 'link' ? 'Link existing task' : 'Import from Basecamp'}</DialogTitle>
                <DialogDescription className="sr-only">{description}</DialogDescription>
                {mode === 'choose' ? <div className="grid gap-2">{(['paste','browse','link'] as const).map((option, i) =>
                    <button type="button" key={option} disabled={busy} className="rounded-md border p-3 text-left hover:bg-muted" onClick={() => choose(option)}>{['Paste Basecamp URL','Browse Basecamp','Link existing task'][i]}</button>)}</div> : <>
                    {mode === 'link' && <label className="grid gap-2 text-sm">SEO Ops task<select className="block w-full rounded-md border bg-background p-2" value={taskId} onChange={event => setTaskId(event.target.value)}><option value="">Choose an unlinked task</option>{eligible.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>}
                    <label className="grid gap-2 text-sm">Basecamp to-do URL<input type="url" className="block w-full rounded-md border bg-background p-2" value={url} onChange={event => setUrl(event.target.value)} /></label>
                    {url && <p className={parsed?.projectId === projectId ? 'text-sm text-muted-foreground' : 'text-sm text-destructive'}>{parsed?.projectId === projectId ? 'Basecamp to-do #' + parsed.todoId : 'Paste a to-do link from this client’s Basecamp project.'}</p>}
                    <button type="button" disabled={busy || parsed?.projectId !== projectId || (mode === 'link' && !taskId)} onClick={submit} className="rounded-md bg-primary p-2 text-primary-foreground hover:bg-primary/90 disabled:opacity-50">{busy ? 'Saving…' : mode === 'link' ? 'Link task' : 'Import task'}</button>
                </>}
                {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
            </DialogContent>
        </Dialog>
        {mode === 'browse' && <BasecampImportModal isOpen clientId={clientId} organizationId={organizationId} preselectedProjectId={projectId} returnFocusTo={importButton} onClose={() => setMode(null)} onSuccess={reload} />}
    </>;
}
