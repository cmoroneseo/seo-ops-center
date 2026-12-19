'use client';
import { useEffect, useRef, useState } from 'react';
import type { TrackedPagePriority } from '@/lib/search-reporting/tracked-pages-verdict';
import { linkedWork, priorityTags } from '@/lib/dashboard/workflow';
import { searchComparisonGap } from '@/lib/dashboard/sources';
import { useRouter } from 'next/navigation';
import {
    ArrowRight,
    ArrowUpRight,
    Bookmark,
    BookmarkCheck,
    CheckCircle2,
    ChevronRight,
    ListChecks,
    Plus,
    SlidersHorizontal,
    Target,
} from 'lucide-react';

import type { DashboardModel } from '@/lib/agency-dashboard/portfolio';
import type { ClientProject, Task } from '@/lib/types';
import { CreateTaskModal } from '@/components/tasks/CreateTaskModal';
import { Mark } from './Mark';

const signals = [
    ['clicks', 'Organic clicks'],
    ['impressions', 'Impressions'],
    ['position', 'Average position'],
] as const;
const filters = [...signals, ['tracked-pages', 'Tracked pages'] as const];
const states = ['Suggested', 'Saved', 'Open tasks', 'Completed'];
export function Priorities({
    clients,
    tasks,
    model,
    userId,
    org,
    full = false,
    clientId,
    signal,
}: {
    clients: ClientProject[];
    tasks: Task[];
    model?: DashboardModel;
    userId: string;
    org: string;
    full?: boolean;
    clientId?: string;
    signal?: string | null;
}) {
    const router = useRouter();
    const storage = 'seo:priorities:' + org + ':' + userId;
    const [saved, setSaved] = useState<string[]>(() => {
        try {
            const v = JSON.parse(localStorage.getItem(storage) ?? '[]');
            return Array.isArray(v) ? v : [];
        } catch {
            return [];
        }
    });
    const [chosenTab, tab] = useState<number>();
    const [client, filter] = useState(clientId ?? '');
    const [type, kind] = useState<string>(filters.find(([key]) => key === signal)?.[0] ?? '');
    const [mine, onlyMine] = useState(false);
    const [focus, choose] = useState('');
    const [create, edit] = useState(false);
    const [added, record] = useState<Task[]>([]);
    const [error, report] = useState('');
    const detail = useRef<HTMLElement>(null);
    const all = [...added, ...tasks];
    const [tracked, setTracked] = useState<{ org: string; items: TrackedPagePriority[] }>();
    const loadPages = full && !!model && !!org;
    useEffect(() => {
        if (!loadPages) return;
        const controller = new AbortController();
        const query = new URLSearchParams({ team: org, ownerPilot: '1', trackedPriorities: '1' });
        fetch('/api/agency-dashboard?' + query, { cache: 'no-store', signal: controller.signal })
            .then(response => response.ok ? response.json() : [])
            .then(items => {
                if (!controller.signal.aborted && Array.isArray(items)) setTracked({ org, items });
            })
            .catch(() => { /* Search declines remain usable if the optional read fails. */ });
        return () => controller.abort();
    }, [loadPages, org]);

    const declines = (model?.cards ?? [])
        .flatMap((card) =>
            signals.flatMap(([key, label]) => {
                const metric = card.metrics[key];
                if (
                    metric.value == null ||
                    metric.previous == null ||
                    metric.change == null ||
                    metric.change === 0 ||
                    searchComparisonGap(card)
                )
                    return [];
                const score = (key === 'position' ? 1 : -1) * metric.change;
                if (score <= 0) return [];
                const id = card.clientId + ':' + key;
                const tag = 'priority-' + key;
                const task = linkedWork(all, card.clientId, tag);
                const state = task ? (task.status === 'done' ? 3 : 2) : saved.includes(id) ? 1 : 0;
                const headline =
                    label +
                    (key === 'position' ? ' worsened by ' : ' fell ') +
                    (score * 100).toFixed(1) +
                    '%';
                return [
                    {
                        id,
                        key,
                        tag,
                        label,
                        score,
                        page: null,
                        card,
                        headline,
                        current: metric.value,
                        previous: metric.previous,
                        task,
                        state,
                    },
                ];
            }),
        )
        .sort((a, b) => b.score - a.score);
    const cards = new Map(model?.cards.map(card => [card.clientId, card]));
    const pages = (loadPages && tracked?.org === org ? tracked.items : []).flatMap(page => {
        const card = cards.get(page?.clientId);
        if (!card || !page.checkpoint || (page.verdict !== 'Needs CTR fix' && page.verdict !== 'Flat')) return [];
        const tag = 'priority-page-' + page.pageKey;
        const id = card.clientId + ':' + tag;
        const task = linkedWork(all, card.clientId, tag);
        const state = task ? (task.status === 'done' ? 3 : 2) : saved.includes(id) ? 1 : 0;
        return [{
            id, tag, card, page, task, state, key: 'tracked-pages', label: 'Tracked page',
            headline: page.title + ' · ' + page.verdict + ' · ' + page.checkpoint + 'd',
        }];
    }).sort((a, b) => Number(a.page.verdict === 'Flat') - Number(b.page.verdict === 'Flat'));
    const rows = [...declines, ...pages];
    const filtered = rows.filter((s) => (!client || s.card.clientId === client) && (!type || s.key === type));
    const status =
        chosenTab ?? (signal && type === signal && client === clientId ? filtered[0]?.state : 0) ?? 0;
    const visible = filtered.filter(
        (s) => s.state === status && (!mine || status < 2 || s.task?.assigneeIds?.includes(userId)),
    );
    const s = visible.find((r) => r.id === focus) ?? visible[0];
    const next = filtered.find((s) => s.state === 0) ?? filtered.find((s) => s.state !== 3);
    const logo = (id: string, name: string) => <Mark client={clients.find((c) => c.id === id)} name={name} />;
    if (!full)
        return (
            <button
                className="priorityStrip"
                onClick={() =>
                    router.push(
                        '/dashboard?view=priorities&days=' +
                            model?.buckets.length +
                            (client ? '&client=' + encodeURIComponent(client) : ''),
                    )
                }
            >
                <ListChecks />
                <span>
                    {next ? (
                        <>
                            <b>{next.card.name}</b> · {next.headline}
                        </>
                    ) : model ? (
                        'No new search declines'
                    ) : (
                        'Loading search priorities…'
                    )}
                </span>
                <strong>
                    Review priorities <ArrowRight />
                </strong>
            </button>
        );
    const base = '/workspace/' + encodeURIComponent(s?.card.clientId ?? '');
    const title = s?.page
        ? (s.page.verdict === 'Needs CTR fix' ? 'Improve CTR for ' : 'Review performance of ') + s.page.title
        : 'Investigate ' + (s?.label.toLowerCase() ?? '') + ' decline for ' + s?.card.name;
    const explanation = s?.page
        ? s.page.reason + ' https://' + s.page.pageKey
        : s ? s.card.name +
          ' recorded ' +
          s.current.toLocaleString() +
          ' for ' +
          s.label.toLowerCase() +
          ' during ' +
          model?.currentLabel +
          ', compared with ' +
          s.previous.toLocaleString() +
          ' during ' +
          model?.previousLabel +
          '.'
        : '';
    function toggle(id: string) {
        const updated = saved.includes(id) ? saved.filter((i) => i !== id) : [...saved, id];
        try {
            localStorage.setItem(storage, JSON.stringify(updated));
            setSaved(updated);
            tab(status === 1 ? 0 : 1);
            choose(id);
            report('');
        } catch {
            report('Could not save this priority on this device.');
        }
    }
    return (
        <>
            <div className="approved">
                <section>
                    <div className="decision">
                        <div className="title">
                            <h1>Priorities</h1>
                            <small className="push">{model?.currentLabel}</small>
                        </div>
                        <div className="decisionTools">
                            <div className="decisionTabs">
                                {states.map((label, i) => (
                                    <button key={label} aria-pressed={i === status} onClick={() => tab(i)}>
                                        {label}
                                        <span>{filtered.filter((r) => r.state === i).length}</span>
                                    </button>
                                ))}
                            </div>
                            <div className="decisionFilters">
                                {status >= 2 ? (
                                    <label className="decisionMine">
                                        <input
                                            type="checkbox"
                                            checked={mine}
                                            onChange={(e) => onlyMine(e.target.checked)}
                                        />
                                        My tasks
                                    </label>
                                ) : (
                                    <SlidersHorizontal />
                                )}
                                <select
                                    aria-label="Filter priorities by client"
                                    value={client}
                                    onChange={(e) => filter(e.target.value)}
                                >
                                    <option value="">All clients</option>
                                    {clients.map((c) => (
                                        <option key={c.id} value={c.id}>
                                            {c.clientName}
                                        </option>
                                    ))}
                                </select>
                                <select
                                    aria-label="Filter priorities by type"
                                    value={type}
                                    onChange={(e) => kind(e.target.value)}
                                >
                                    <option value="">All signals</option>
                                    {filters.map(([key, label]) => (
                                        <option key={key} value={key}>
                                            {label}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        {error && <p role="alert">{error}</p>}
                        {s ? (
                            <div className="decisionGrid">
                                <article className="decisionList">
                                    <div className="decisionLabel">
                                        <b>
                                            {visible.length}{' '}
                                            {visible.length === 1 ? 'priority' : 'priorities'}
                                        </b>
                                        <span>Highest priority first</span>
                                    </div>
                                    <div className="decisionScroll">
                                        {visible.map((r) => (
                                            <button
                                                key={r.id}
                                                aria-pressed={s.id === r.id}
                                                onClick={() => {
                                                    choose(r.id);
                                                    if (matchMedia('(max-width: 880px)').matches)
                                                        detail.current?.scrollIntoView();
                                                }}
                                            >
                                                {logo(r.card.clientId, r.card.name)}
                                                <span>
                                                    <small>
                                                        {r.card.name} <i>·</i> {r.label}
                                                    </small>
                                                    <b>{r.headline}</b>
                                                    <small>{r.page?.reason ?? model?.currentLabel}</small>
                                                </span>
                                                <ChevronRight />
                                            </button>
                                        ))}
                                    </div>
                                    <details>
                                        <summary>How priorities are ranked</summary>
                                        <p>
                                            Search Console declines are ordered by percentage change compared
                                            with the previous period. Tracked pages follow, with CTR fixes before
                                            flat results at the latest 14, 30 or 60-day check. Saved suggestions stay on this device.
                                            Task links follow the client and metric or tracked page.
                                        </p>
                                    </details>
                                </article>
                                <article ref={detail} className="decisionDetail">
                                    <div className="decisionHead">
                                        <button onClick={() => router.push(base)}>
                                            {logo(s.card.clientId, s.card.name)}
                                            {s.card.name}
                                            <ArrowUpRight />
                                        </button>
                                        {s.task ? (
                                            <span className="decisionStatus">
                                                {s.task.status === 'done' ? <CheckCircle2 /> : <ListChecks />}
                                                {s.task.status.replace('_', ' ')}
                                            </span>
                                        ) : (
                                            <button onClick={() => toggle(s.id)}>
                                                {status === 1 ? <BookmarkCheck /> : <Bookmark />}
                                                {status === 1 ? 'Unsave' : 'Save for later'}
                                            </button>
                                        )}
                                        <button
                                            className="action primary"
                                            onClick={() =>
                                                s.task ? router.push('/tasks?task=' + s.task.id) : edit(true)
                                            }
                                        >
                                            {s.task ? <ListChecks /> : <Plus />}
                                            {s.task ? 'View task' : 'Create task'}
                                        </button>
                                    </div>
                                    <div className="decisionBody">
                                        <div className="decisionTitle">
                                            <h2>{s.headline}</h2>
                                        </div>
                                        {s.page ? (
                                            <>
                                                <p>{s.page.reason}</p>
                                                <p className="break-all">{s.page.pageKey}</p>
                                                <div className="decisionStep">
                                                    <h3>{s.task ? 'Linked task' : 'Recommended next step'}</h3>
                                                    <b>{s.task?.title ?? title}</b>
                                                    <p>{s.page.verdict === 'Needs CTR fix'
                                                        ? 'Review the search result title and description for this page.'
                                                        : 'Review visibility and ranking trends before choosing the next update.'}</p>
                                                    <div>
                                                        <a className="action" href={base + '?source=tracked-pages'}>
                                                            Open tracked pages <ArrowUpRight />
                                                        </a>
                                                    </div>
                                                </div>
                                            </>
                                        ) : <>
                                        <p>{explanation}</p>
                                        <table aria-label="Supporting data">
                                            <thead>
                                                <tr>
                                                    <th>Evidence</th>
                                                    <th>Previous</th>
                                                    <th>Current</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {signals.map(([k, label]) => (
                                                    <tr key={k}>
                                                        <td>{label}</td>
                                                        <td>
                                                            {s.card.metrics[k].previous?.toLocaleString() ??
                                                                '—'}
                                                        </td>
                                                        <td>
                                                            {s.card.metrics[k].value?.toLocaleString() ?? '—'}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                        <button
                                            className="decisionGoal"
                                            onClick={() =>
                                                router.push(base + '?tab=overview&studio=strategy')
                                            }
                                        >
                                            <Target />
                                            <span>
                                                <b>{s.card.name}</b>
                                                <small>Review campaign goals</small>
                                            </span>
                                            <ChevronRight />
                                        </button>
                                        <div className="decisionStep">
                                            <h3>{s.task ? 'Linked task' : 'Recommended next step'}</h3>
                                            <b>{s.task?.title ?? title}</b>
                                            <p>
                                                Compare queries and landing pages for the two periods. Check
                                                which pages account for the change before updating the
                                                campaign.
                                            </p>
                                            <div>
                                                <button
                                                    className="action"
                                                    onClick={() => router.push(s.card.links.insights)}
                                                >
                                                    Search performance <ArrowUpRight />
                                                </button>
                                            </div>
                                        </div>
                                        </>}
                                    </div>
                                </article>
                            </div>
                        ) : (
                            <article className="uiEmpty">
                                <ListChecks />
                                <h2>{model ? 'No priorities in this view' : 'Search data unavailable'}</h2>
                                <button
                                    className="action"
                                    onClick={() => {
                                        tab(0);
                                        filter('');
                                        kind('');
                                        onlyMine(false);
                                    }}
                                >
                                    Show all suggestions
                                </button>
                            </article>
                        )}
                    </div>
                </section>
            </div>
            {s && create && (
                <CreateTaskModal
                    isOpen
                    onClose={() => edit(false)}
                    onCreated={(t) => {
                        record((old) => [t, ...old]);
                        edit(false);
                        tab(2);
                        onlyMine(false);
                        choose(s.id);
                    }}
                    organizationId={org}
                    currentUserId={userId}
                    defaultClientId={s.card.clientId}
                    defaultClientName={s.card.name}
                    defaultTitle={title}
                    defaultDescription={explanation}
                    defaultCategory="strategy"
                    defaultTags={s.page ? [s.tag] : priorityTags(s.key, model?.buckets.length ?? 28)}
                />
            )}
        </>
    );
}
