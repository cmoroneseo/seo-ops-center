'use client';

import { useEffect, useState } from 'react';
import { PanelsTopLeft, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useOrganization } from '@/components/providers/organization-provider';
import { getClients } from '@/lib/supabase/clients';
import { getTasksByClient } from '@/lib/supabase/tasks';
import { ClaudeBundleError, flattenClaudeZip } from '@/lib/approvals-v2/claude-bundle';
import { canWriteApproval } from '@/lib/approvals-v2/permissions';
import { mockupDocUrl, mockupFileKeys, mockupFiles, mockupPayloadFromUploads, titleFromFilename, validMockupFile, type MockupFileKey, type MockupPayload } from '@/lib/approvals-v2/mockup';

type VersionTarget = { requestId: string; itemId: string; expectedVersionId: string };
type UploadTarget = VersionTarget | { clientId: string; taskId: string; title: string };
type Completion = { action: 'complete'; target: UploadTarget; payload: MockupPayload };
type Reserved = { slot: MockupFileKey; objectKey: string; signedUrl: string; index?: number; title?: string };

const endpoint = '/api/approval-requests/mockups';
const post = (body: unknown) => fetch(endpoint, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const field = 'mt-1 block min-h-10 w-full rounded-lg border border-input bg-background p-2 text-sm';

export function MockupUploadButton({ task, version, onUploaded, docUrl }: {
  task?: { id: string; title: string; clientId: string; clientName?: string; organizationId: string };
  version?: VersionTarget;
  onUploaded?: () => Promise<void>;
  docUrl?: string | null;
}) {
  const { organization, memberships } = useOrganization();
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clients, setClients] = useState<{ id: string; name: string }[] | null>(null);
  const [tasks, setTasks] = useState<{ id: string; title: string }[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Completion>();
  const orgId = task?.organizationId ?? organization?.id;
  const canCreate = memberships.some(member => member.organizationId === orgId && canWriteApproval(member.role));

  useEffect(() => {
    if (!open || !orgId || task || version) return;
    let active = true;
    void getClients(orgId).then(rows => {
      if (active) setClients(rows.map(row => ({ id: row.id, name: row.clientName })));
    }).catch(() => {
      if (active) setError('Clients could not be loaded.');
    });
    return () => { active = false; };
  }, [open, orgId, task, version]);

  useEffect(() => {
    if (!open || !clientId || task || version) return;
    let active = true;
    void getTasksByClient(clientId, true).then(rows => {
      if (active) setTasks(rows);
    }).catch(() => {
      if (active) setError('Tasks could not be loaded.');
    });
    return () => { active = false; };
  }, [open, clientId, task, version]);

  if (!version && !canCreate) return null;

  async function save(form?: FormData) {
    setError('');
    setBusy('Checking files…');
    try {
      let completion = pending;
      if (!completion && form) {
        const selection = version ?? {
          clientId: task?.clientId ?? clientId, taskId: task?.id ?? String(form.get('task') ?? ''),
          title: String(form.get('title') ?? '').trim(),
        };
        const spec = String(form.get('docUrl') ?? '').trim();
        if (spec && !mockupDocUrl.safeParse(spec).success) throw new Error('Enter a valid HTTPS spec link.');
        const chosen = form.getAll('pages').filter((entry): entry is File => entry instanceof File && !!entry.name);
        if (!chosen.length) throw new Error('Choose an HTML file or a Claude Design export.');
        if (chosen.length > 8) throw new Error('Add up to 8 pages.');
        setBusy('Preparing pages…');
        const pages = await Promise.all(chosen.map(async file => {
          const zip = file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip' || file.type === 'application/x-zip-compressed';
          if (zip) {
            if (file.size > 40 * 1024 * 1024) throw new Error('Each export must be 40 MB or smaller.');
            try {
              const flat = flattenClaudeZip(new Uint8Array(await file.arrayBuffer()));
              const html = new File([flat.html], 'page.html', { type: 'text/html' });
              if (!validMockupFile('htmlKey', html.type, html.size, html.name)) {
                throw new Error(`${file.name} is larger than 20 MB after images and fonts are included.`);
              }
              return { file: html, title: flat.title || titleFromFilename(file.name) };
            } catch (cause) {
              if (cause instanceof ClaudeBundleError) throw new Error(cause.message);
              throw cause;
            }
          }
          const mime = file.type || 'text/html';
          if (!file.name.toLowerCase().endsWith('.html') || !validMockupFile('htmlKey', mime, file.size, file.name.toLowerCase().endsWith('.html') ? file.name : `${file.name}.html`)) {
            throw new Error('Each page must be an HTML file or a Claude Design .zip export, 20 MB or smaller.');
          }
          return { file, title: titleFromFilename(file.name) };
        }));
        const screenshots: Partial<Record<MockupFileKey, File>> = {};
        if (pages.length === 1 && !chosen[0].name.toLowerCase().endsWith('.zip')) {
          for (const slot of mockupFileKeys) {
            if (slot === 'htmlKey') continue;
            const file = form.get(slot);
            if (!(file instanceof File) || !file.name) continue;
            if (!validMockupFile(slot, file.type, file.size, file.name)) {
              throw new Error(`${mockupFiles[slot].label} must use the expected format and be 20 MB or smaller.`);
            }
            screenshots[slot] = file;
          }
        }
        const metadata = pages.length > 1 || chosen.some(file => file.name.toLowerCase().endsWith('.zip'))
          ? { pages: pages.map(page => ({ name: 'page.html', mime: 'text/html', size: page.file.size, title: page.title })) }
          : {
            htmlKey: { name: pages[0].file.name.toLowerCase().endsWith('.html') ? pages[0].file.name : 'page.html', mime: 'text/html', size: pages[0].file.size },
            ...Object.fromEntries(mockupFileKeys.flatMap(slot => {
              const file = screenshots[slot];
              return file ? [[slot, { name: file.name, mime: file.type, size: file.size }]] : [];
            })),
          };
        const reserved = await post({ action: 'reserve', target: selection, files: metadata });
        const result = await reserved.json();
        if (!reserved.ok) throw new Error(result.error);
        setBusy('Uploading files…');
        const uploads = result.uploads as Reserved[];
        const uploaded = await Promise.all(uploads.map(async entry => {
          const file = entry.slot === 'htmlKey'
            ? pages[entry.index ?? 0].file
            : screenshots[entry.slot];
          if (!file) throw new Error('HTML upload could not be confirmed.');
          const sent = await fetch(entry.signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type || 'text/html' }, body: file });
          if (!sent.ok) throw new Error(entry.slot === 'htmlKey' ? 'A page could not be uploaded.' : `${mockupFiles[entry.slot].label} could not be uploaded.`);
          return entry;
        }));
        const htmlUploads = uploaded.filter(entry => entry.slot === 'htmlKey').sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        if (!htmlUploads.length) throw new Error('HTML upload could not be confirmed.');
        const payload: MockupPayload = pages.length > 1
          ? mockupPayloadFromUploads(htmlUploads.map((entry, index) => ({ htmlKey: entry.objectKey, title: pages[index].title })), spec || null)
          : {
            htmlKey: htmlUploads[0].objectKey,
            ...Object.fromEntries(uploaded.filter(entry => entry.slot !== 'htmlKey').map(entry => [entry.slot, entry.objectKey])),
            docUrl: spec || null,
          };
        completion = { action: 'complete', target: selection, payload };
        setPending(completion);
      }
      if (!completion) return;
      setBusy('Saving mockup…');
      const response = await post(completion);
      const result = await response.json();
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) setPending(undefined);
        throw new Error(result.error);
      }
      setOpen(false);
      setPending(undefined);
      window.dispatchEvent(new Event('approvals:changed'));
      if (onUploaded) await onUploaded();
      else window.location.assign(`/approvals/${result.requestId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not upload the mockup.');
    } finally {
      setBusy('');
    }
  }

  const label = version ? 'Upload new version' : 'New mockup';
  const Icon = version ? Upload : PanelsTopLeft;
  return <Dialog open={open} onOpenChange={value => {
    if (busy) return;
    setOpen(value);
    setError('');
    if (!value) {
      setClientId('');
      setTasks(null);
    }
  }}>
    <DialogTrigger asChild><Button variant="outline" size={version ? 'sm' : 'default'}><Icon size={16} />{label}</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogTitle>{label}</DialogTitle>
      <DialogDescription>Add one or more HTML files, or a Claude Design export. Several pages share one client link.</DialogDescription>
      {pending ? <div className="space-y-3">
        <p className="text-sm">Files uploaded. Finish saving this mockup.</p>
        <Button disabled={!!busy} onClick={() => void save()}>{busy || 'Retry save'}</Button>
      </div> : <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        void save(new FormData(event.currentTarget));
      }}>
        <fieldset disabled={!!busy} className="space-y-4">
          {!version && <>
            {task ? <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">{task.clientName && `${task.clientName} / `}{task.title}</p> : <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Client<select className={field} required value={clientId} onChange={event => {
                setClientId(event.target.value);
                setTasks(null);
                setError('');
              }}>
                <option value="">{clients ? 'Select a client' : 'Loading clients…'}</option>
                {clients?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select></label>
              <label className="text-sm font-medium">Task<select name="task" key={clientId} className={field} required disabled={!clientId}>
                <option value="">{!clientId ? 'Select a client first' : tasks ? 'Select a task' : 'Loading tasks…'}</option>
                {tasks?.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
              </select></label>
            </div>}
            <label className="block text-sm font-medium">Title<input className={field} name="title" maxLength={200} required /></label>
          </>}
          <label className="block text-sm font-medium">Pages
            <input className={field} type="file" name="pages" accept=".html,.zip,text/html,application/zip" multiple required />
          </label>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Screenshots, optional</summary>
            <div className="mt-3 space-y-3">
              {mockupFileKeys.filter(slot => slot !== 'htmlKey').map(slot => <label key={slot} className="block font-medium">
                {mockupFiles[slot].label}
                <input className={field} type="file" name={slot} accept={`.${mockupFiles[slot].extension},${mockupFiles[slot].mime}`} />
              </label>)}
            </div>
          </details>
          <label className="block text-sm font-medium">Spec link <span className="font-normal text-muted-foreground">(optional)</span>
            <input className={field} name="docUrl" type="url" placeholder="https://docs.google.com/…" defaultValue={docUrl ?? ''} maxLength={2048} />
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Up to 20 MB per file.</p>
          <Button type="submit" disabled={!!busy}>{busy || label}</Button>
        </div>
      </form>}
      {busy && <span className="sr-only" role="status">{busy}</span>}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </DialogContent>
  </Dialog>;
}
