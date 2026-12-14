'use client';

import { OwnerOperation } from './OwnerOperation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpRight, LockKeyhole, Search } from 'lucide-react';
import { filterDirectory, type DirectoryClient } from '@/lib/dashboard/client-directory';
import { DEFAULT_CLIENT_STATUS_FILTER, type ClientStatusFilter } from '@/lib/workspace/client-status-filter';

export function ClientDirectory({ operations, clients, campaignsEnabled, deliveryEnabled, tasksEnabled }: { operations?: { organizationId: string; userId: string } | null; clients: DirectoryClient[] | null; campaignsEnabled: boolean; deliveryEnabled: boolean; tasksEnabled: boolean }) {
    const [query, setQuery] = useState('');
    const [status, setStatus] = useState<ClientStatusFilter>(DEFAULT_CLIENT_STATUS_FILTER);
    const [manager, setManager] = useState('');
    const [mine, setMine] = useState(false);
    const managers = Array.from(new Map(clients?.map(c => [c.managerKey, c.manager])))
        .sort((a, b) => a[1].localeCompare(b[1]));
    const visible = filterDirectory(clients ?? [], query, status, manager, mine);
    const scope = visible.length === 1 ? '?client=' + encodeURIComponent(visible[0].id) : '';
    const key = operations && 'seo:directory:' + operations.organizationId + ':' + operations.userId;
    const [ready, setReady] = useState(false);
    useEffect(() => {
        if (!key) return;
        try {
            const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
            if (saved && typeof saved.query === 'string' && typeof saved.manager === 'string' &&
                ['Current', 'Active', 'Onboarding', 'Paused', 'Cancelled', 'All'].includes(saved.status)) {
                setQuery(saved.query);
                setManager(saved.manager);
                setStatus(saved.status);
                setMine(saved.mine === true);
            }
        } catch { /* Storage is optional. */ }
        setReady(true);
    }, [key]);
    useEffect(() => {
        if (!ready || !key) return;
        try { sessionStorage.setItem(key, JSON.stringify({ query, manager, status, mine })); }
        catch { /* Private browsing may disable storage. */ }
    }, [ready, key, query, manager, status, mine]);
    function reset() {
        setQuery('');
        setStatus(DEFAULT_CLIENT_STATUS_FILTER);
        setManager('');
        setMine(false);
    }
    return (
        <div className="approved ownerReview directory" data-tasks={tasksEnabled}>
            <section>
                <div className="reviewHeader" style={{ flexWrap: 'wrap' }}>
                    <a href={'/experience' + (visible[0]?.status === 'Active' ? scope : '')}><ArrowLeft />Performance</a>
                    {campaignsEnabled && <Link href={'/experience/campaigns' + scope} prefetch={false}>Campaigns</Link>}
                    {deliveryEnabled && <Link href={'/experience/deliverables' + scope} prefetch={false}>Deliverables</Link>}
                    {tasksEnabled && <Link href={'/experience/tasks' + scope} prefetch={false}>Tasks</Link>}
                    <span><LockKeyhole />{operations ? 'Owner workspace' : 'Read-only pilot'}</span>
                </div>
                <div className="rosterTitle">
                    <h1>Clients</h1>
                    {operations && clients && <OwnerOperation area="clients" access={operations} />}
                    <Link href="/workspace" prefetch={false}>Classic list <ArrowUpRight size={16} /></Link>
                </div>
                {clients === null ? <p role="alert">Could not load clients. Reload this page or open Classic.</p> : <>
                    <div className="rosterFilters">
                        <label><Search size={17} /><input type="search" aria-label="Search clients"
                            placeholder="Client, domain or manager" value={query} onChange={e => setQuery(e.target.value)} /></label>
                        <select aria-label="Client status" value={status} onChange={e => setStatus(e.target.value as ClientStatusFilter)}>
                            <option value="Current">Active &amp; onboarding</option>
                            <option>Active</option><option>Onboarding</option><option>Paused</option>
                            <option value="Cancelled">Cancelled (archived)</option><option value="All">All statuses</option>
                        </select>
                        <select aria-label="Account manager" value={manager} onChange={e => setManager(e.target.value)}>
                            <option value="">All managers</option>
                            {managers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                        </select>
                        <button aria-pressed={mine} onClick={() => setMine(!mine)}>My clients</button>
                    </div>
                    <div className="rosterCount">
                        <span role="status">{visible.length} of {clients.length} clients</span>
                        <button onClick={reset}>Reset filters</button>
                    </div>
                    {!visible.length ? <p>{clients.length ? 'No clients match these filters.' : 'No clients in this organization.'}</p> :
                        <ul>{visible.map(c => (
                            <li key={c.id}>
                                <div><strong>{c.name}</strong><small>{c.domain || 'No domain'}</small></div>
                                <span className="rosterStatus" data-status={c.status}>{c.status ?? 'Unknown'}</span>
                                <div>{c.manager}<small>{[c.engagement, c.tier && 'Tier ' + c.tier].filter(Boolean).join(' · ')}</small></div>
                                <div className="rosterLinks">
                                    {operations && <OwnerOperation area="clients" clientId={c.id} access={operations} />}
                                    {c.status === 'Active' && <a href={'/experience?client=' + encodeURIComponent(c.id)}
                                        aria-label={'Performance for ' + c.name}>Performance</a>}
                                    {tasksEnabled && <Link href={'/experience/tasks?client=' + encodeURIComponent(c.id)}
                                        prefetch={false} aria-label={'Tasks for ' + c.name}>Tasks</Link>}
                                    {campaignsEnabled && <a href={'/experience/campaigns?client=' + encodeURIComponent(c.id)}>Campaigns</a>}
                                    {deliveryEnabled && <a href={'/experience/deliverables?client=' + encodeURIComponent(c.id)}>Deliverables</a>}
                                    <a href={'/workspace/' + encodeURIComponent(c.id)} aria-label={'Open ' + c.name + ' in Classic'}>
                                        Classic <ArrowUpRight size={15} />
                                    </a>
                                </div>
                            </li>
                        ))}</ul>}
                </>}
            </section>
        </div>
    );
}
