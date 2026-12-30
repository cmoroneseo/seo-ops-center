'use client';

import { useEffect, useState } from 'react';
import { getTodayPT, isValidHttpUrl } from '@/lib/seo-catchup/dates';
import { getClientChangeLog, type ClientChangeLogEntry } from '@/lib/supabase/change-log';

const inputClass = 'mt-1 block w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground focus:ring-2 focus:ring-primary/40';

export function ApprovalLink({ url }: { url: unknown }) {
    if (!isValidHttpUrl(url)) return null;
    return <a href={url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">Approval link</a>;
}

export function ScopeDateFields({ date, setDate, url, setUrl }: {
    date: string;
    setDate: (value: string) => void;
    url: string;
    setUrl: (value: string) => void;
}) {
    return (
        <div className="space-y-2 text-xs text-muted-foreground">
            <label className="block">Effective date (PT)
                <input type="date" required max={getTodayPT()} value={date} onChange={e => setDate(e.target.value)} className={inputClass} />
            </label>
            <label className="block">Approval link (optional)
                <input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://" className={inputClass} />
            </label>
        </div>
    );
}

function CorrectionForm({ entry, onCancel, onSaved }: {
    entry: ClientChangeLogEntry;
    onCancel: () => void;
    onSaved: (entry: ClientChangeLogEntry) => void;
}) {
    const [date, setDate] = useState(entry.effectiveDate ?? getTodayPT());
    const [url, setUrl] = useState(entry.approvalUrl ?? '');
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setSaving(true);
        setError('');
        try {
            const response = await fetch(`/api/clients/${entry.clientId}/change-log/${entry.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ effectiveDate: date, approvalUrl: url.trim() || null, reason: reason.trim() }),
            });
            const data = await response.json();
            if (!response.ok) {
                setError(data.error ?? 'Could not save this correction.');
                return;
            }
            onSaved({ ...entry, effectiveDate: data.effectiveDate, approvalUrl: data.approvalUrl ?? undefined });
            window.dispatchEvent(new Event('client-activity:data-changed'));
        } catch {
            setError('Could not confirm the correction. Reload history before retrying.');
        } finally {
            setSaving(false);
        }
    }

    return (
        <form onSubmit={submit} className="mt-2 rounded-lg bg-muted/40 p-3">
            <fieldset disabled={saving} className="space-y-2">
                <ScopeDateFields date={date} setDate={setDate} url={url} setUrl={setUrl} />
                <label className="block text-muted-foreground">Reason for correction
                    <textarea required rows={2} value={reason} onChange={e => setReason(e.target.value)} className={inputClass} />
                </label>
                {error && <p role="alert" className="text-destructive">{error}</p>}
                <div className="flex items-center justify-end gap-3">
                    <button type="button" onClick={onCancel}>Cancel</button>
                    <button type="submit" disabled={!reason.trim()} className="rounded-md bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">
                        {saving ? 'Saving…' : 'Save correction'}
                    </button>
                </div>
            </fieldset>
        </form>
    );
}

export function ScopeChangeHistory({ organizationId, clientId }: { organizationId: string; clientId: string }) {
    const [entries, setEntries] = useState<ClientChangeLogEntry[] | null>(null);
    const [editing, setEditing] = useState<string | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let active = true;
        getClientChangeLog(organizationId, clientId, { throwOnError: true })
            .then(rows => { if (active) setEntries(rows); })
            .catch(() => { if (active) setFailed(true); });
        return () => { active = false; };
    }, [organizationId, clientId]);

    return (
        <section className="space-y-2 text-xs">
            <h3 className="text-sm font-medium">Scope change history</h3>
            {failed ? <p role="alert" className="text-destructive">Could not load scope changes.</p>
                : !entries?.length && <p className="text-muted-foreground">{entries ? 'No scope changes yet.' : 'Loading history…'}</p>}
            {entries?.map(entry => (
                <div key={entry.id} className="border-t border-border/60 pt-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>{entry.effectiveDate ?? 'Undated'}</span>
                        <span>{entry.prevSeoHours ?? '—'}h → {entry.newSeoHours ?? '—'}h</span>
                        {entry.status === 'applied' ? (
                            <button disabled={editing !== null} className="ml-auto text-primary disabled:opacity-50" onClick={() => setEditing(entry.id)}>Correct date</button>
                        ) : <span>{entry.status}</span>}
                        <ApprovalLink url={entry.approvalUrl} />
                    </div>
                    {editing === entry.id && (
                        <CorrectionForm entry={entry} onCancel={() => setEditing(null)} onSaved={updated => {
                            setEntries(rows => rows?.map(row => row.id === updated.id ? updated : row) ?? null);
                            setEditing(null);
                        }} />
                    )}
                </div>
            ))}
        </section>
    );
}
