'use client';

import { useCallback, useEffect, useState } from 'react';
import { BrandIntelligence } from '@/components/approved/BrandIntelligence';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, Clock3, Copy, ClipboardCheck, Loader2 } from 'lucide-react';
import { activationDue, activationSetup, connectionState, exactAccount, type ConnectionState } from '@/lib/seo-ops-logic';
import type { ClientIntegration } from '@/lib/types';
import { campaignDraft } from '@/lib/dashboard/campaign-draft';
import type { ApprovedGuidance } from '@/lib/dashboard/brand-intelligence';
import { approvedGuidance } from './actions';

const connectionLabel: Record<ConnectionState, string> = {
    connected: 'Connected', error: 'Needs reconnecting', missing: 'Not connected',
};
const field = 'mt-1.5 w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground';
const card = 'rounded-xl border bg-card p-5';
const muted = 'text-sm text-muted-foreground';
const scope = (value: number | null) => value != null && +value > 0 ? String(+value) : '';

import { Sources, type Account, type Position, type Todo } from './Sources';

export function Activation({ initialName, accounts, organizationId }: {
    initialName: string; accounts: Account[] | null; organizationId: string;
}) {
    const [selected, select] = useState(() => exactAccount(accounts, initialName));
    const account = accounts?.find(row => row.id === selected);
    const matches = accounts?.filter(row => initialName && row.name.trim().toLowerCase() === initialName.trim().toLowerCase());
    return <>
        <div className="mx-auto max-w-6xl px-4 pt-5 sm:px-8">
            <label className="text-sm font-medium">SEO Ops account
                <select className={field} value={selected} onChange={event => select(event.target.value)}>
                    <option value="">Unlinked preview · {initialName || 'Choose an account'}</option>
                    {accounts?.map(row => <option key={row.id} value={row.id}>{row.name} · {row.domain || 'Domain missing'}</option>)}
                </select>
            </label>
            {!accounts ? <p role="alert">Account lookup unavailable.</p> : initialName && !account &&
                <p className={muted}>{matches?.length ? 'Confirm the matching account and domain above.' : 'No exact account name match. Check the domain before selecting an account.'}</p>}
        </div>
        <Plan key={selected} account={account} organizationId={organizationId} initialName={account?.name || initialName}/>
    </>;
}

function Plan({ initialName, account, organizationId }: {
    initialName: string; account?: Account; organizationId: string;
}) {
    const [guidance, setGuidance] = useState<string[]>([]);
    const [hours, setHours] = useState(account ? scope(account.seo_hours) : '8');
    const [name, setName] = useState(initialName);
    const [date, setDate] = useState(account?.launch_date || '2026-12-01');
    const [quantity, setQuantity] = useState(account ? scope(account.blogs_due_per_month) : '3');
    const [topic, setTopic] = useState('');
    const [todos, setTodos] = useState<Todo[] | null>();
    const [integrations, setIntegrations] = useState<ClientIntegration[] | null>();
    const [copy, setCopy] = useState('');
    const [review, setReview] = useState(false);
    const [opportunities, setOpportunities] = useState<Position[]>([]);
    const [approved, setApproved] = useState<ApprovedGuidance | null>(null);
    const [guidanceLoaded, setGuidanceLoaded] = useState(false);
    const [researchLoaded, setResearchLoaded] = useState(false);
    const researchSettled = useCallback(() => setResearchLoaded(true), []);
    const [copied, setCopied] = useState('');
    // Clear the loaded flag in this render, before the effect refreshes approved guidance.
    const [guidanceSeen, setGuidanceSeen] = useState(guidance);
    if (guidanceSeen !== guidance) {
        setGuidanceSeen(guidance);
        setGuidanceLoaded(false);
    }
    useEffect(() => {
        // Reload whenever the guidance panel changes so the draft uses the latest approved entries.
        if (!account) return;
        let live = true;
        approvedGuidance(account.id).then(value => { if (live) setApproved(value); }, () => { if (live) setApproved(null); })
            .finally(() => { if (live) setGuidanceLoaded(true); });
        return () => { live = false; };
    }, [account, guidance]);
    useEffect(() => {
        if (!account) return;
        const controller = new AbortController();
        fetch('/api/integrations/status?clientId=' + encodeURIComponent(account.id) + '&orgId=' + encodeURIComponent(organizationId),
            { signal: controller.signal, cache: 'no-store' })
            .then(response => response.ok ? response.json() : Promise.reject(new Error('Status unavailable')))
            .then((data: { integrations: ClientIntegration[] }) => setIntegrations(data.integrations))
            .catch(() => { if (!controller.signal.aborted) setIntegrations(null); });
        return () => controller.abort();
    }, [account, organizationId]);
    const checks = activationSetup(account?.project ? todos : null);
    const done = checks.filter(check => check.done).length;
    const researched = checks.some(check => check.label === 'Research keywords' && check.done);
    const connections = integrations ? { ga4: connectionState(integrations, 'ga4'), gsc: connectionState(integrations, 'gsc') } : null;
    const analyticsReady = connections?.ga4 === 'connected' && connections.gsc === 'connected';
    const setupNote = !account ? 'Select an SEO Ops account to read setup progress from Basecamp.'
        : !account.project ? 'Link a Basecamp project to read setup progress.'
        : todos === undefined ? 'Reading setup progress from Basecamp…'
        : todos === null ? 'Could not read Basecamp, so setup shows as not done.'
        : 'From the Basecamp setup list. Check off to-dos there.';
    const valid = date && Number.isInteger(+quantity) && +quantity > 0 && +quantity <= 100;
    const due = valid ? activationDue(date, +quantity, new Date()) : null;
    const expected = due?.due ?? null;
    const count = due && account?.scheduled ? account.scheduled[due.month] ?? 0 : null;
    const gap = expected === null || count === null ? null : expected - count;
    const client = name.trim() || 'Client';
    const focus = topic.trim() || 'Select the first approved calendar topic';
    // Wait for every account input so the draft never reports guidance or connections as missing while they load.
    const loading = !!account && (!guidanceLoaded || !researchLoaded || integrations === undefined
        || (!!account.project && todos === undefined));
    const draft = campaignDraft({
        client, month: due?.month ?? '', due: expected ?? 0, scheduled: count, hours, focus: topic, opportunities,
        pending: account?.project && todos ? checks.filter(check => !check.done).map(check => check.label) : [],
        linked: !!account?.project && !!account.domain, analyticsReady, guidance: account ? approved : null,
    });
    const brief = [
        client + ' · ' + date,
        'First brief — ' + focus,
        ...guidance,
        'Strategist • Confirm service area, search intent and conversion goal. Compare existing landing pages before choosing a new page or refresh.',
        'Writer • Answer the main customer question, cite approved service facts, add a relevant internal link and a clear booking action.',
        'Reviewer • Check scope, factual claims, title, H1 and tracking. Record the live URL after approval.',
        'Measurement • Compare organic clicks and qualified leads over matched 28-day windows. Flag missing baseline data.',
    ].join('\n\n');
    return <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 text-foreground sm:px-8">
        <Link href="/workspace" className="inline-flex items-center gap-2 text-sm text-[var(--ops-link)]"><ArrowLeft size={16}/> Clients</Link>
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div><h1 className="text-3xl font-bold tracking-tight">Campaign activation</h1>
            <p className={muted}>Scope changes reset on reload. Approved guidance is saved to this client.</p>
            <p className={muted}>Owner preview · {account ? 'Scope, setup and scheduled content from SEO Ops and Basecamp' : 'Sample scope'}</p></div>
            <button className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                disabled={!name.trim() || !valid || (!review && loading)} onClick={() => setReview(!review)}>
                {loading && !review
                    ? <span className="inline-flex items-center gap-2" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading account data…</span>
                    : <>{review ? 'Edit intake' : 'Generate campaign draft'} <ArrowRight size={16}/></>}
            </button>
        </header>
        {account && <BrandIntelligence client={account.id} onChange={setGuidance}/>}
        <Sources account={account} organizationId={organizationId} name={initialName} onResearch={setOpportunities} onResearchSettled={researchSettled}
            onTopic={setTopic} onQuantity={setQuantity} onSetup={setTodos} />
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_330px]">
            <div className="min-w-0 space-y-5">
                <section className={card}>
                    <h2 className="mb-4 text-lg font-semibold">{review ? client + ' · Launch month' : 'Confirm scope'}</h2>
                    {!review && <div className="grid gap-4 text-sm font-medium sm:grid-cols-2">
                        <label>Client name<input readOnly={!!account} className={field} value={name} maxLength={100} onChange={e=>setName(e.target.value)}/></label>
                        <label>Scope starts<input type="date" className={field} value={date} onChange={e=>setDate(e.target.value)}/></label>
                        <label>Average monthly SEO hours<input type="number" min="0" className={field} value={hours} onChange={e=>setHours(e.target.value)}/></label>
                        <label>Content pieces per month<input type="number" min={1} max={100} className={field} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
                    </div>}
                    <div aria-live="polite" className="my-4 grid grid-cols-3 gap-3 rounded-lg bg-muted p-4">
                        {[[expected, due?.upcoming ? 'Due in launch month' : 'Due this month'],[count,'Scheduled'],[gap === null ? null : Math.max(0,gap),'To schedule']].map(([value,label])=>
                            <div key={label}><div className="text-2xl font-semibold">{value ?? '—'}</div><div className={muted}>{label}</div></div>)}
                    </div>
                    <p className={muted}>{!valid ? 'Enter a date and 1–100 monthly pieces.' : !account ? 'Select an SEO Ops account to count scheduled content.' : gap === null ? 'Scheduled content is unavailable. Check Deliverables before scheduling work.' : gap < 0 ? 'Review excess work with the strategist.' : gap === 0 ? 'Scope covered. Start with an existing item.' : 'Match existing pages and briefs before adding work.'}</p>
                </section>
                {review && <section className={card} aria-busy={loading || undefined}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="text-lg font-semibold">Campaign draft</h2>
                        <button className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50"
                            disabled={loading}
                            onClick={async()=>{try {await navigator.clipboard.writeText(draft.summary); setCopied('Copied');} catch {setCopied('Select the draft text to copy manually.');}}}>
                            <Copy size={15}/> Copy draft</button>
                    </div>
                    <p className={muted}>For strategist approval. Nothing is assigned or activated from this draft. <span role="status">{copied}</span></p>
                    <div className="mt-5 space-y-5">
                        <section className="space-y-2">
                            <h3 className="text-sm font-semibold text-primary">Goal</h3>
                            <p className="break-words text-sm font-medium">{draft.objective}</p>
                            <p className={muted}>{draft.basis} · {draft.source}</p>
                            <p className={muted}>Starts {date} · {hours || 'Unconfirmed'} SEO hours per month</p>
                        </section>
                        <section className="space-y-2 border-t border-border pt-5">
                            <h3 className="text-sm font-semibold text-primary">Content plan</h3>
                            <ul className="space-y-1 text-sm">{draft.rules.map(rule => <li key={rule} className="break-words">{rule}</li>)}</ul>
                            {draft.slots.length > 0 && <>
                                <p className="pt-2 text-sm font-medium">Content candidates</p>
                                <p className={muted}>Check for overlapping intent and scheduled topics before assigning.</p>
                                <ul className="list-disc space-y-1 pl-5 text-sm">{draft.slots.map((slot, index) => <li key={index} className="break-words">{slot}</li>)}</ul>
                            </>}
                        </section>
                        <section className="space-y-4 border-t border-border pt-5">
                            <h3 className="text-sm font-semibold text-primary">Phases</h3>
                            {draft.phases.map((phase, index) => <div key={phase.title} className="space-y-1 text-sm">
                                <p className="font-medium">Day {(index + 1) * 30} · {phase.title}</p>
                                <ul className="space-y-1">{phase.actions.map(action => <li key={action} className="break-words">{action}</li>)}</ul>
                                <p className={muted}>{phase.measure}</p>
                            </div>)}
                        </section>
                        {draft.missing.length > 0 && <section className="space-y-2 rounded-lg bg-muted p-3 text-sm">
                            <h3 className="font-semibold">Still needed</h3>
                            <ul className="list-disc space-y-1 pl-5">{draft.missing.map(item => <li key={item}>{item}</li>)}</ul>
                        </section>}
                    </div>
                </section>}
                <section className={card}>
                    <h2 className="mb-3 text-lg font-semibold">First content brief</h2>
                    <label className="text-sm">Approved topic or target page<input className={field} placeholder="From the content calendar" value={topic} onChange={e=>setTopic(e.target.value)}/></label>
                    <div className="my-4 whitespace-pre-line break-words text-sm leading-6">{brief}</div>
                    <button disabled={!topic.trim() || !name.trim() || !valid} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
                        onClick={async()=>{try {await navigator.clipboard.writeText(brief); setCopy('Copied');} catch {setCopy('Select the brief text to copy manually.');}}}>
                        <Copy size={15}/> Copy brief</button> <span role="status" className={muted}>{copy}</span>
                </section>
            </div>
            <aside className="space-y-5">
                <section className={card}>
                    <h2 className="flex items-center gap-2 font-semibold"><ClipboardCheck size={18}/> Launch review</h2>
                    <p className="mt-4 text-sm font-semibold text-[var(--ops-link)]">Ready now</p>
                    <p className="mt-1 text-sm">{researched ? 'Compare target queries with existing service pages.' : 'Research service keywords and local competitors.'}</p>
                    <p className="mt-4 flex items-center gap-2 text-sm font-semibold"><Clock3 size={15}/> Waiting on input</p>
                    <p className={muted}>{account?.project ? 'Review linked project scope.' : 'Account manager · Verify the domain and Basecamp match.'}{!analyticsReady && ' Confirm analytics access.'}</p>
                    <p className="mt-4 text-sm font-semibold">Needs a decision</p>
                    <p className={muted}>Strategist · Confirm how content, directory listings and Business Profile work fit the monthly hours.</p>
                </section>
                <section className={card}>
                    <h2 className="flex justify-between font-semibold">Setup checks <span>{done} / {checks.length}</span></h2>
                    <progress className="my-3 h-2 w-full accent-primary" value={done} max={checks.length}/>
                    <p role="status" className={muted}>{setupNote}</p>
                    {checks.map(check => <div key={check.label} className="mt-3 flex items-start gap-3 border-t pt-3 text-sm">
                        {check.done ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-primary" aria-label="Done"/>
                            : <Circle size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-label="Not done"/>}
                        <span>{check.label}{check.done === null && todos && <span className="block text-muted-foreground">Not found in the Basecamp setup list</span>}</span>
                    </div>)}
                </section>
                <section className={card}>
                    <h2 className="font-semibold">Tracking connections</h2>
                    {!account ? <p className={muted + ' mt-3'}>Select an SEO Ops account to check connections.</p>
                        : <>{([['ga4', 'Google Analytics'], ['gsc', 'Search Console']] as const).map(([service, label]) =>
                            <p key={service} className="mt-3 flex justify-between gap-3 border-t pt-3 text-sm">{label}
                                <span className={connections?.[service] === 'connected' ? 'text-[var(--ops-link)]' : 'text-muted-foreground'}>
                                    {connections ? connectionLabel[connections[service]] : integrations === null ? 'Unavailable' : 'Checking…'}</span></p>)}
                            <Link className="mt-3 inline-block text-sm text-[var(--ops-link)]" href={'/workspace/' + account.id + '?tab=integrations'}>Manage connections →</Link></>}
                </section>
            </aside>
        </div>
    </div>;
}
