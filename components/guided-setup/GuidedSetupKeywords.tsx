'use client';

import { useId, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { addClientKeyword, clientKeywordsPath, deactivateClientKeyword, promoteClientKeywords } from '@/lib/client-keywords/client';
import { CLIENT_KEYWORD_SOURCES, KEYWORD_INTENTS, type ClientKeyword, type ClientKeywordFields } from '@/lib/client-keywords/keywords';
import { saveClientProfile } from '@/lib/supabase/topical-map';

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm';
const LABEL = 'grid gap-1 text-sm font-medium';
const EMPTY_KEYWORD: ClientKeywordFields = {
    keyword: '', intent: null, service: null, location: null, priority: null, source: 'manual',
};

export function GuidedSetupKeywords({
    clientId, keywords, rivals, busy, onBusy, onKeywords, onRivals,
}: {
    clientId: string;
    keywords: ClientKeyword[];
    rivals: string[];
    busy: boolean;
    onBusy: (busy: boolean) => void;
    onKeywords: (keywords: ClientKeyword[]) => void;
    onRivals: (rivals: string[]) => void;
}) {
    const [draft, setDraft] = useState(EMPTY_KEYWORD);
    const [rival, setRival] = useState('');
    const [selected, setSelected] = useState<string[]>([]);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const keywordsHeading = useId();
    const rivalsHeading = useId();

    async function run(operation: () => Promise<void>) {
        onBusy(true);
        setError('');
        setMessage('');
        try {
            await operation();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Unable to save. Try again.');
        } finally {
            onBusy(false);
        }
    }

    function addKeyword(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        void run(async () => {
            const row = await addClientKeyword(clientId, {
                ...draft,
                service: draft.service?.trim() || null,
                location: draft.location?.trim() || null,
            });
            if (!keywords.some(keyword => keyword.id === row.id)) onKeywords([...keywords, row]);
            setDraft(EMPTY_KEYWORD);
        });
    }

    function deactivate(id: string) {
        void run(async () => {
            await deactivateClientKeyword(clientId, id);
            setSelected(selected.filter(value => value !== id));
            onKeywords(keywords.filter(keyword => keyword.id !== id));
        });
    }

    function track() {
        void run(async () => {
            const result = await promoteClientKeywords(clientId, selected);
            if (!result.ok) throw new Error(result.message);
            setMessage(result.message);
        });
    }

    function saveRivals(next: string[]) {
        void run(async () => {
            const result = await saveClientProfile(clientId, { rivals: next });
            if (!result.success) throw new Error(result.error || 'Unable to save competitors.');
            onRivals(next);
            setRival('');
        });
    }

    return (
        <div className="space-y-6">
            <section aria-labelledby={keywordsHeading} className="space-y-3">
                <h3 id={keywordsHeading} className="text-sm font-semibold">Keywords</h3>
                {keywords.length === 0 && <p className="text-sm text-muted-foreground">No keywords added yet.</p>}
                {keywords.length > 0 && (
                    <ul className="divide-y divide-border rounded-md border border-border">
                        {keywords.map(row => (
                            <li key={row.id} className="flex items-center justify-between gap-2 px-3 py-2">
                                <label className="flex min-w-0 items-start gap-2 text-sm">
                                    <input
                                        type="checkbox"
                                        className="mt-1"
                                        checked={selected.includes(row.id)}
                                        disabled={busy || (selected.length >= 100 && !selected.includes(row.id))}
                                        onChange={event => setSelected(event.target.checked
                                            ? [...selected, row.id] : selected.filter(id => id !== row.id))}
                                        aria-label={`Select ${row.keyword} for tracking`}
                                    />
                                    <span className="min-w-0 break-words">
                                        <span className="block font-medium">{row.keyword}</span>
                                        <span className="text-xs capitalize text-muted-foreground">
                                            {[row.intent, row.service, row.location, row.priority && `Priority ${row.priority}`, row.source].filter(Boolean).join(' · ')}
                                        </span>
                                    </span>
                                </label>
                                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => deactivate(row.id)}
                                    aria-label={`Deactivate ${row.keyword}`}>
                                    Deactivate
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}
                <div className="flex flex-wrap items-center gap-2">
                    <a href={`${clientKeywordsPath(clientId)}/export?format=semrush`} download
                        className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                        Export CSV
                    </a>
                    <Button type="button" size="sm" variant="outline" disabled={busy || !selected.length} onClick={track}>
                        Track in Search Console
                    </Button>
                </div>
                {message && (
                    <div role="status" className="text-sm">
                        {message}{' '}
                        <Link className="underline" href={`/workspace/${encodeURIComponent(clientId)}?tab=rankings`}>View Rankings</Link>
                    </div>
                )}
                <form onSubmit={addKeyword} className="grid gap-3 sm:grid-cols-2">
                    <label className={`${LABEL} sm:col-span-2`}>
                        Keyword
                        <Input required maxLength={500} value={draft.keyword} onChange={event => setDraft({ ...draft, keyword: event.target.value })} />
                    </label>
                    <label className={LABEL}>
                        Intent
                        <select className={SELECT} value={draft.intent ?? ''} onChange={event => setDraft({ ...draft, intent: (event.target.value || null) as ClientKeywordFields['intent'] })}>
                            <option value="">Select intent</option>
                            {KEYWORD_INTENTS.map(intent => <option key={intent} value={intent}>{intent}</option>)}
                        </select>
                    </label>
                    <label className={LABEL}>
                        Priority
                        <select className={SELECT} value={draft.priority ?? ''} onChange={event => setDraft({ ...draft, priority: Number(event.target.value) || null })}>
                            <option value="">Select priority</option>
                            {[1, 2, 3, 4, 5].map(priority => <option key={priority} value={priority}>{priority}</option>)}
                        </select>
                    </label>
                    <label className={LABEL}>
                        Service
                        <Input maxLength={160} value={draft.service ?? ''} onChange={event => setDraft({ ...draft, service: event.target.value })} />
                    </label>
                    <label className={LABEL}>
                        Location
                        <Input maxLength={160} value={draft.location ?? ''} onChange={event => setDraft({ ...draft, location: event.target.value })} />
                    </label>
                    <label className={LABEL}>
                        Source
                        <select className={SELECT} value={draft.source} onChange={event => setDraft({ ...draft, source: event.target.value as ClientKeywordFields['source'] })}>
                            {CLIENT_KEYWORD_SOURCES.map(source => <option key={source} value={source}>{source}</option>)}
                        </select>
                    </label>
                    <Button type="submit" size="sm" className="self-end justify-self-start" disabled={busy || !draft.keyword.trim()}>
                        Add keyword
                    </Button>
                </form>
            </section>
            <section aria-labelledby={rivalsHeading} className="space-y-2 border-t border-border pt-4">
                <h3 id={rivalsHeading} className="text-sm font-semibold">Competitors</h3>
                {rivals.length === 0 && <p className="text-sm text-muted-foreground">No competitors added yet.</p>}
                <ul>
                    {rivals.map(value => (
                        <li key={value} className="flex items-center justify-between gap-2 text-sm">
                            <span className="min-w-0 break-words">{value}</span>
                            <Button type="button" variant="ghost" size="sm" disabled={busy}
                                aria-label={`Remove competitor ${value}`} onClick={() => saveRivals(rivals.filter(current => current !== value))}>
                                Remove
                            </Button>
                        </li>
                    ))}
                </ul>
                <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
                    event.preventDefault();
                    const value = rival.trim();
                    if (value && !rivals.some(current => current.toLowerCase() === value.toLowerCase())) saveRivals([...rivals, value]);
                }}>
                    <label className={`${LABEL} min-w-36 flex-1`}>
                        Competitor name or website
                        <Input value={rival} onChange={event => setRival(event.target.value)} maxLength={500} />
                    </label>
                    <Button type="submit" variant="outline" disabled={busy || !rival.trim()}>Add competitor</Button>
                </form>
            </section>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
    );
}
