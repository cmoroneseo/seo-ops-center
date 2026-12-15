'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, CheckCircle2, Clock3, Copy, ClipboardCheck } from 'lucide-react';
import { campaignDraft, type Opportunity } from '@/lib/dashboard/campaign-draft';
import { activationDue } from '@/lib/seo-ops-logic';

const setup = [
    'Add the project to the SEO platform',
    'Confirm cookie tracking',
    'Connect Analytics and Search Console',
    'Connect reporting to the client portal',
    'Benchmark organic traffic and leads',
    'Research keywords',
    'Add keywords to position tracking',
    'Prepare the roadmap and recommendations',
    'Review campaign launch',
];
const field = 'mt-1.5 w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground';
const card = 'rounded-xl border bg-card p-5';
const muted = 'text-sm text-muted-foreground';
const scope = (value: number | null) => value != null && +value > 0 ? String(+value) : '';

import { Sources, type Account } from './Sources';

export function Activation({ initialName, accounts, organizationId }: {
    initialName: string; accounts: Account[] | null; organizationId: string;
}) {
    const [selected, select] = useState('');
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
    const [hours, setHours] = useState(account ? scope(account.seo_hours) : '8');
    const [name, setName] = useState(initialName);
    const [date, setDate] = useState(account?.launch_date || '2026-12-01');
    const [quantity, setQuantity] = useState(account ? scope(account.blogs_due_per_month) : '3');
    const [existing, setExisting] = useState('');
    const [topic, setTopic] = useState('');
    const [verified, setVerified] = useState<string[]>([]);
    const [copy, setCopy] = useState('');
    const [market, setMarket] = useState('');
    const [local, setLocal] = useState(false);
    const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
    const [phase, setPhase] = useState(0);
    const [review, setReview] = useState(false);
    const valid = date && Number.isInteger(+quantity) && +quantity > 0 && +quantity <= 100;
    const due = valid ? activationDue(date, +quantity, new Date()) : null;
    const expected = due?.due ?? null;
    const count = existing !== '' && Number.isInteger(+existing) && +existing >= 0 ? +existing : null;
    const gap = expected === null || count === null ? null : expected - count;
    const client = name.trim() || 'Client';
    const draft = campaignDraft({
        client, month: due?.month ?? '', due: expected ?? 0, scheduled: count, hours,
        focus: topic, market, local, opportunities, linked: !!account?.project && !!account.domain,
        pending: setup.filter(item => !verified.includes(item)), analyticsReady: verified.includes(setup[2]),
    });
    const step = draft.phases[phase];
    const focus = draft.target || 'Select the first approved calendar topic';
    const brief = [
        client + ' · ' + date,
        'First brief — ' + focus, draft.objective, draft.basis,
        'Strategist • Confirm service area, search intent and conversion goal. Compare existing landing pages before choosing a new page or refresh.',
        'Writer • Answer the main customer question, cite approved service facts, add a relevant internal link and a clear booking action.',
        'Reviewer • Check scope, factual claims, title, H1 and tracking. Record the live URL after approval.',
        'Measurement • Compare organic clicks and qualified leads over matched 28-day windows. Flag missing baseline data.',
    ].join('\n\n');
    return <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 text-foreground sm:px-8">
        <Link href="/workspace" className="inline-flex items-center gap-2 text-sm text-[var(--ops-link)]"><ArrowLeft size={16}/> Clients</Link>
        <header className="flex flex-wrap items-center justify-between gap-3">
            <div><h1 className="text-3xl font-bold tracking-tight">Campaign activation</h1>
            <p className={muted}>Owner preview · {account ? 'Scope from the SEO Ops account' : 'Sample scope'} and setup checklist · Changes last until reload</p></div>
            <button className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                disabled={!name.trim() || !valid} onClick={() => { setPhase(0); setReview(!review); }}>
                {review ? 'Edit intake' : 'Generate campaign'} <ArrowRight size={16}/>
            </button>
        </header>
        <Sources account={account} organizationId={organizationId} name={initialName}
            onResearch={setOpportunities} onTopic={setTopic} onQuantity={setQuantity} />
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_330px]">
            <div className="min-w-0 space-y-5">
                <section className={card}>
                    <h2 className="mb-4 text-lg font-semibold">{review ? client + ' · ' + due?.month : 'Confirm scope'}</h2>
                    {!review && <div className="grid gap-4 text-sm font-medium sm:grid-cols-2">
                        <label>Service area<input className={field} value={market} onChange={e=>setMarket(e.target.value)} placeholder="Confirmed cities or region"/></label>
                        <label className="flex items-center gap-2"><input className="accent-primary" type="checkbox" checked={local} onChange={e=>setLocal(e.target.checked)}/>Local SEO included in scope</label>
                        <label>Client name<input readOnly={!!account} className={field} value={name} maxLength={100} onChange={e=>setName(e.target.value)}/></label>
                        <label>Scope starts<input type="date" className={field} value={date} onChange={e=>setDate(e.target.value)}/></label>
                        <label>Average monthly SEO hours<input type="number" min="0" className={field} value={hours} onChange={e=>setHours(e.target.value)}/></label>
                        <label>Content pieces per month<input type="number" min={1} max={100} className={field} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
                        <label>Already scheduled this month<input type="number" min={0} placeholder="Awaiting calendar check" className={field} value={existing} onChange={e=>setExisting(e.target.value)}/></label>
                    </div>}
                    <div aria-live="polite" className="my-4 grid grid-cols-3 gap-3 rounded-lg bg-muted p-4">
                        {[[expected, due?.upcoming ? 'Due in launch month' : 'Due this month'],[count,'Scheduled'],[gap === null ? null : Math.max(0,gap),'To schedule']].map(([value,label])=>
                            <div key={label}><div className="text-2xl font-semibold">{value ?? '—'}</div><div className={muted}>{label}</div></div>)}
                    </div>
                    <p className={muted}>{!valid ? 'Enter a date and 1–100 monthly pieces.' : gap === null ? 'Check the calendar before scheduling work.' : gap < 0 ? 'Review excess work with the strategist.' : gap === 0 ? 'Scope covered. Start with an existing item.' : 'Match existing pages and briefs before adding work.'}</p>
                </section>
                {review && <section className={card}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="text-lg font-semibold">90-day campaign draft</h2>
                        <button className="rounded-lg border px-3 py-2 text-sm hover:bg-muted" onClick={() => {
                            const url = URL.createObjectURL(new Blob([draft.summary, '\n\n', brief], { type: 'text/plain' }));
                            const link = document.createElement('a');
                            link.href = url;
                            link.download = 'campaign-' + due?.month + '.txt';
                            link.click();
                            setTimeout(() => URL.revokeObjectURL(url), 1000);
                        }}>Download plan</button>
                    </div>
                    <p className="my-2 break-words">{draft.objective}</p>
                    <p className={muted}>{draft.basis} · {hours || 'Unconfirmed'} monthly SEO hours</p>
                    <div className="my-4 flex gap-2 rounded-lg bg-muted p-1">
                        {draft.phases.map((item, index) => <button key={item.title} aria-pressed={phase === index}
                            className="flex-1 rounded-md py-2 text-sm font-medium aria-pressed:bg-card aria-pressed:text-[var(--ops-link)]"
                            onClick={()=>setPhase(index)}>Day {(index+1)*30}</button>)}
                    </div>
                    <h3 className="font-semibold">{step.title}</h3>
                    <ul>{step.actions.map(action => <li key={action} className="break-words border-b py-3 text-sm">{action}</li>)}</ul>
                    <p className="my-3 rounded-lg bg-muted p-3 text-sm">{step.measure}</p>
                    {phase === 0 && draft.slots.length > 0 && <details open>
                        <summary className="cursor-pointer text-sm font-semibold">Content candidates · {draft.slots.length}</summary>
                        <p className={muted}>Check for overlapping intent and scheduled topics before assigning.</p>
                        <ol className="ml-5 list-decimal text-sm">{draft.slots.map((slot,index)=>
                            <li className="break-words py-1" key={index}>{slot}</li>)}</ol>
                    </details>}
                </section>}
                <section className={card}>
                    <h2 className="mb-3 text-lg font-semibold">First content brief</h2>
                    <label className="text-sm">Approved topic or target page<input className={field} placeholder="From the content calendar" value={topic} onChange={e=>setTopic(e.target.value)}/></label>
                    <div className="my-4 whitespace-pre-line break-words text-sm leading-6">{brief}</div>
                    <button disabled={!draft.target || !name.trim() || !valid} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
                        onClick={async()=>{try {await navigator.clipboard.writeText(brief); setCopy('Copied');} catch {setCopy('Select the brief text to copy manually.');}}}>
                        <Copy size={15}/> Copy brief</button> <span role="status" className={muted}>{copy}</span>
                </section>
            </div>
            <aside className="space-y-5">
                <section className={card}>
                    <h2 className="flex items-center gap-2 font-semibold"><ClipboardCheck size={18}/> Launch review</h2>
                    <p className="mt-4 text-sm font-semibold text-[var(--ops-link)]">Ready now</p>
                    <p className="mt-1 text-sm">{verified.includes(setup[5]) ? 'Compare target queries with existing service pages.' : 'Research service keywords and local competitors.'}</p>
                    <p className="mt-4 flex items-center gap-2 text-sm font-semibold"><Clock3 size={15}/> Waiting on input</p>
                    <p className={muted}>{account?.project ? 'Review linked project scope.' : 'Account manager · Verify the domain and Basecamp match.'}{!verified.includes(setup[2]) && ' Confirm analytics access.'}</p>
                    <p className="mt-4 text-sm font-semibold">Needs a decision</p>
                    <p className={muted}>Strategist · Confirm how content, directory listings and Business Profile work fit the monthly hours.</p>
                </section>
                <section className={card}>
                    <h2 className="flex justify-between font-semibold">Setup checks <span>{verified.length} / {setup.length}</span></h2>
                    <progress className="my-3 h-2 w-full accent-primary" value={verified.length} max={setup.length}/>
                    {setup.map(item=><label key={item} className="flex cursor-pointer items-start gap-3 border-t py-3 text-sm">
                        <input type="checkbox" className="mt-1 accent-primary" checked={verified.includes(item)} onChange={e=>setVerified(e.target.checked ? [...verified,item] : verified.filter(v=>v!==item))}/>
                        {item}</label>)}
                    {verified.length===setup.length && <p className={muted}><CheckCircle2 size={16}/> Checklist reviewed locally</p>}
                </section>
            </aside>
        </div>
    </div>;
}
