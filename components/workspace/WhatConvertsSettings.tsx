'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { PhoneCall, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Profile } from '@/lib/whatconverts/store';

const statusLabels = {
    never_synced: 'Never synced',
    ok: 'Synced',
    invalid_profile_410: 'WhatConverts profile invalid or unavailable (410)',
    error: 'Sync failed',
};

type Settings = { profile: Profile | null; canManageIntegrations: boolean };
type Action = 'Save' | 'Sync' | 'Disconnect';

async function loadSettings(endpoint: string, signal?: AbortSignal): Promise<Settings> {
    const response = await fetch(endpoint, { signal, cache: 'no-store', redirect: 'error' });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !('profile' in data)) {
        throw new Error(data?.error || 'Could not load WhatConverts settings.');
    }
    return data;
}

export function WhatConvertsSettings({ clientId }: { clientId: string }) {
    const endpoint = '/api/clients/' + encodeURIComponent(clientId) + '/whatconverts';
    const [settings, setSettings] = useState<Settings>();
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState<Action>();
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const profile = settings?.profile;

    useEffect(() => {
        const controller = new AbortController();
        loadSettings(endpoint, controller.signal).then(value => {
            if (!controller.signal.aborted) setSettings(value);
        }).catch(err => {
            if (!controller.signal.aborted) setError(err.message);
        });
        return () => controller.abort();
    }, [endpoint]);

    async function run(action: Action, mapping?: Record<string, unknown>) {
        if (busy || !settings?.canManageIntegrations) return;
        if (action === 'Disconnect' && !window.confirm('Disconnect WhatConverts for this client? Tracked Pages will stop showing its lead counts.')) return;
        setBusy(action);
        setError('');
        setNotice('');
        try {
            const sync = action === 'Sync';
            const response = await fetch(endpoint + (sync ? '/sync' : ''), {
                method: sync ? 'POST' : action === 'Save' ? 'PUT' : 'DELETE',
                redirect: 'error',
                ...(mapping && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mapping) }),
            });
            const data = await response.json().catch(() => null);
            if (response.status === 403) {
                setSettings({ ...settings, canManageIntegrations: false });
                setEditing(false);
            }
            if (!response.ok || !data) {
                const message = data?.error || 'WhatConverts request failed.';
                if (sync && profile && (response.status === 410 || data?.status === 'error')) {
                    setSettings({ ...settings, profile: { ...profile, lastError: message,
                        syncStatus: response.status === 410 ? 'invalid_profile_410' : 'error' } });
                } else {
                    setError(message);
                }
                return;
            }
            if (sync) {
                setNotice('Sync complete · ' + data.upserted.toLocaleString() + ' leads processed.');
                setSettings(await loadSettings(endpoint));
            } else {
                setSettings({ ...settings, profile: data.profile });
                setEditing(false);
                setNotice(action === 'Save' ? 'WhatConverts mapping saved.' : 'WhatConverts disconnected.');
            }
        } catch {
            setError('Could not update WhatConverts settings. Refresh to check the latest status.');
        } finally {
            setBusy(undefined);
        }
    }

    function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void run('Save', {
            account_id: Number(fields.get('account_id')),
            profile_id: Number(fields.get('profile_id')),
            host_aliases: String(fields.get('host_aliases')).split(',').map(host => host.trim()).filter(Boolean),
        });
    }

    return <section aria-labelledby="whatconverts-title" className="space-y-4 rounded-xl border border-border bg-card p-4 text-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="whatconverts-title" className="flex items-center gap-2 font-semibold"><PhoneCall aria-hidden className="size-4 text-primary" />WhatConverts</h3>
            {settings && <span className="rounded-full bg-muted px-2 py-1 text-xs font-medium">
                {profile ? statusLabels[profile.syncStatus] : 'Not mapped'}
            </span>}
        </div>
        <p className="text-muted-foreground">Link a profile to show organic search calls and forms in Tracked Pages. Google Business Profile leads are excluded.</p>
        {!settings && !error && <p role="status">Loading mapping…</p>}
        {profile && <>
            <dl className="grid gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-2 lg:grid-cols-4">
                <div><dt className="text-xs text-muted-foreground">Account ID</dt><dd>{profile.accountId}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Profile ID</dt><dd>{profile.profileId}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Host aliases</dt><dd className="break-all">{profile.hostAliases.join(', ') || '—'}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Last successful sync</dt><dd>{profile.lastSyncedAt
                    ? <time dateTime={profile.lastSyncedAt}>{new Date(profile.lastSyncedAt).toLocaleString()}</time> : '—'}</dd></div>
            </dl>
            {profile.lastError && <p role="alert" className="text-destructive">Last error · {profile.lastError}</p>}
        </>}
        {settings?.canManageIntegrations && (editing || !profile ?
            <form onSubmit={save} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="space-y-1 text-xs font-medium">Account ID
                        <Input name="account_id" defaultValue={profile?.accountId} inputMode="numeric" pattern="[1-9][0-9]*" required disabled={!!busy} />
                    </label>
                    <label className="space-y-1 text-xs font-medium">Profile ID
                        <Input name="profile_id" defaultValue={profile?.profileId} inputMode="numeric" pattern="[1-9][0-9]*" required disabled={!!busy} />
                    </label>
                    <label className="space-y-1 text-xs font-medium sm:col-span-2">Host aliases (comma-separated, optional)
                        <Input name="host_aliases" defaultValue={profile?.hostAliases.join(', ')} placeholder="shop.example.com, go.example.com" disabled={!!busy} />
                    </label>
                </div>
                {profile && <p className="text-xs text-muted-foreground">Changing this mapping resets sync coverage. Sync again after saving.</p>}
                <div className="flex gap-2">
                    <Button type="submit" disabled={!!busy}>{busy ? 'Saving…' : 'Save mapping'}</Button>
                    {profile && <Button type="button" variant="outline" disabled={!!busy} onClick={() => { setEditing(false); setError(''); }}>Cancel</Button>}
                </div>
            </form> :
            <div className="flex flex-wrap gap-2">
                <Button disabled={!!busy} onClick={() => void run('Sync')}><RefreshCw aria-hidden className={busy === 'Sync' ? 'animate-spin' : ''} />{busy === 'Sync' ? 'Syncing…' : 'Sync now'}</Button>
                <Button variant="outline" disabled={!!busy} onClick={() => { setEditing(true); setNotice(''); setError(''); }}>Edit mapping</Button>
                <Button variant="ghost" className="text-destructive" disabled={!!busy} onClick={() => void run('Disconnect')}>Disconnect</Button>
            </div>)}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {notice && <p role="status" className="text-muted-foreground">{notice}</p>}
    </section>;
}
