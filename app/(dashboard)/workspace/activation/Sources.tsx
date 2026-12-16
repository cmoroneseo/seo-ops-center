'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export type Account = {
    id: string; name: string; domain: string | null; project: string | null; launch_date: string | null;
    seo_hours: number | null; blogs_due_per_month: number | null;
    /** Content deliverables per 'YYYY-MM' month; null when they could not be read. */
    scheduled: Record<string, number> | null;
};
type Project = { id: number; name: string };
export type Todo = { id: number; title: string; completed: boolean };
export type Position = { query: string; position: number };

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
    const response = await fetch(url, { signal, cache: 'no-store' });
    if (!response.ok) throw new Error('Source unavailable');
    return response.json();
}

export function Sources({ account, organizationId, name, onTopic, onQuantity, onSetup, onResearch, onResearchSettled }: {
    account?: Account; organizationId: string; name: string;
    onTopic: (value: string) => void; onQuantity: (value: string) => void;
    onResearch: (rows: Position[]) => void;
    /** Called once the keyword research request settles, whether it succeeded or not. */
    onResearchSettled: () => void;
    onSetup: (todos: Todo[] | null) => void;
}) {
    const [projects, setProjects] = useState<Project[]>([]);
    const [project, setProject] = useState(account?.project || '');
    const [status, setStatus] = useState('Checking authorized Basecamp projects…');
    const [positions, setPositions] = useState<Position[]>([]);
    const [research, setResearch] = useState('Checking Search Console…');
    const base = '/api/integrations/basecamp/';
    const org = '?organizationId=' + encodeURIComponent(organizationId);
    useEffect(() => {
        const controller = new AbortController();
        const signal = controller.signal;
        read<{projects: Project[]}>(base + 'projects' + org, signal).then(({projects}) => {
            if (signal.aborted) return;
            setProjects(projects);
            const match = projects.find(p => String(p.id) === account?.project);
            if (account?.project) {
                setStatus(match ? 'Linked · ' + match.name : 'Linked project unavailable. Check access.');
                if (!match) onSetup(null);
                return;
            }
            const candidates = projects.filter(p => name.trim() && p.name.toLowerCase().startsWith(name.trim().toLowerCase() + ' '));
            setStatus(candidates.length === 1 ? 'Suggested project · ' + candidates[0].name : 'Choose a project for read-only review.');
        }).catch(() => {
            if (signal.aborted) return;
            setStatus('Basecamp unavailable. Check the connection.');
            if (account?.project) onSetup(null);
        });
        if (account) {
            read<{connected:boolean; positions:Position[]}>('/api/topical-map/keyword-positions?clientId=' + encodeURIComponent(account.id), signal)
                .then(data => {
                    if (signal.aborted) return;
                    const opportunities = data.positions.filter(p => p.position >= 4 && p.position <= 20)
                        .sort((a,b) => a.position - b.position).slice(0,5);
                    setPositions(data.connected ? opportunities : []);
                    onResearch(data.connected ? opportunities : []);
                    setResearch(!data.connected ? 'Connect Search Console to research this account.' :
                        opportunities.length ? 'Search Console · Average positions 4–20' : 'No queries found in positions 4–20.');
                    onResearchSettled();
                }).catch(() => {
                    if (signal.aborted) return;
                    setResearch('Search Console unavailable. Retry by refreshing.');
                    onResearchSettled();
                });
        }
        return () => controller.abort();
    }, [account, name, org, onSetup, onResearch, onResearchSettled]);
    return <section className="grid gap-5 rounded-xl border bg-card p-5 text-sm md:grid-cols-2">
        <div className="min-w-0 space-y-2">
            <h2 className="font-semibold">Basecamp scope</h2>
            <p role="status" className="text-muted-foreground">{status}</p>
            {!account?.project && <select className="w-full rounded-lg border bg-background p-2" aria-label="Preview Basecamp project"
                value={project} onChange={e=>setProject(e.target.value)}>
                <option value="">Preview a project</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>}
            {projects.some(p=>String(p.id)===project) && <Lists key={project} query={org + '&projectId=' + encodeURIComponent(project)} onQuantity={onQuantity}
                onSetup={project === account?.project ? onSetup : undefined}/>}
            {account && <Link className="inline-block text-[var(--ops-link)]" href={'/workspace/'+account.id+'?tab=integrations&setup=basecamp'}>Review project connection →</Link>}
        </div>
        <div className="space-y-2">
            <h2 className="font-semibold">Keyword opportunities</h2>
            <p className="text-muted-foreground">{account ? research : 'Select a verified SEO Ops account to research ranking queries.'}</p>
            {positions.map(p => <button key={p.query} className="flex w-full justify-between gap-3 rounded-lg border p-2 text-left hover:bg-muted"
                onClick={()=>onTopic(p.query)}><span>{p.query}</span><span className="text-[var(--ops-link)]">{p.position.toFixed(1)} →</span></button>)}
            {!!positions.length && <p>Select a query to draft the brief. Confirm search intent before approval.</p>}
        </div>
    </section>;
}

function Lists({query, onQuantity, onSetup}: {query:string; onQuantity:(value:string)=>void; onSetup?:(todos:Todo[]|null)=>void}) {
    const [groups, setGroups] = useState<{title:string; todos:Todo[]}[]>([]);
    const [notice, setNotice] = useState('Reading scope and setup…');
    useEffect(() => {
        const controller = new AbortController();
        const signal = controller.signal;
        const base = '/api/integrations/basecamp/';
        async function load() {
            const {todolists} = await read<{todolists:{id:number; title:string; name:string}[]}>(base+'todolists'+query, signal);
            const relevant = todolists.filter(list=>/^(contract deliverables|set up seo campaign)$/i.test((list.title || list.name).trim()));
            const result = await Promise.all(relevant.map(async list => {
                const {todos} = await read<{todos:Todo[]}>(base+'todos'+query+'&todolistId='+list.id,signal);
                return {title:list.title || list.name,todos};
            }));
            if (signal.aborted) return;
            setGroups(result);
            onSetup?.(result.find(group => /^set up seo campaign$/i.test(group.title.trim()))?.todos ?? []);
            setNotice(result.length < 2 ? 'Check for missing scope or setup lists.' : '');
        }
        load().catch(()=>{
            if (signal.aborted) return;
            setNotice('Could not verify lists. Check Basecamp access.');
            onSetup?.(null);
        });
        return ()=>controller.abort();
    }, [query, onSetup]);
    return <>{notice && <p role="status">{notice}</p>}{groups.map(group=><details key={group.title} className="rounded-lg border p-3">
        <summary className="cursor-pointer font-medium">{group.title} · {group.todos.length} returned</summary>
        {!group.todos.length && <p>Verify list availability in Basecamp.</p>}
        {group.todos.map(todo=>{
            const quantity = /(?:blog|content|service pages).*?\b(\d{1,2})\s+per month/i.exec(todo.title)?.[1];
            return <div key={todo.id} className="mt-2 border-t pt-2">{todo.completed ? 'Done · ' : ''}{todo.title}
                {quantity && <button className="block text-[var(--ops-link)]" onClick={()=>onQuantity(quantity)}>Use {quantity} pieces/month</button>}
            </div>;
        })}
    </details>)}</>;
}
