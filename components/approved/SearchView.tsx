'use client';

import { useState, useEffect } from 'react';
import { ApprovalQueue } from './ApprovalQueue';
import { Analytics, Connections } from './Sources';
import { sourceHref } from '@/lib/dashboard/sources';
import { clientSectionHref } from '@/lib/dashboard/work';
import type { WorkDraft } from '@/lib/dashboard/workflow';
import { Priorities } from './Priorities';
import { useSearchParams, useRouter } from 'next/navigation';
import {
    ArrowRight,
    ArrowUp,
    Calendar,
    ChevronDown,
    ChevronRight,
    Flag,
    Globe,
    ArrowUpRight,
    Plus,
    Square,
    Layers,
} from 'lucide-react';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { useOrganization } from '@/components/providers/organization-provider';
import { useAgencyDashboardEnabled } from '@/components/agency-dashboard/use-enabled';
import { dashboardPortfolioPath } from '@/lib/agency-dashboard/request';
import type { DashboardModel } from '@/lib/agency-dashboard/portfolio';
import type { ClientProject, Task } from '@/lib/types';
import { getTasksByClient } from '@/lib/supabase/tasks';
import { ClientNav } from './ClientNav';
import { WorkspaceSections, sections } from './WorkspaceSections';
import { Clients } from './Clients';
import { Mark } from './Mark';
import { Button } from './Tasks';
import { Delta, Graph, Spark, fmt } from './Graph';

const keys = ['clicks', 'impressions', 'position', 'ctr'] as const;
const labels = ['Organic clicks', 'Impressions', 'Avg. position', 'CTR'];
type Metrics = DashboardModel['kpis'];
type Series = DashboardModel['kpiSeries'];

function stats(metrics?: Metrics, series?: Series, prior?: Series) {
    return keys.map((key) => {
        const m = metrics?.[key];
        return {
            value: m?.value ?? null,
            delta: key === 'position' ? (m?.absolute ?? null) : m?.change == null ? null : m.change * 100,
            a: series?.[key] ?? [],
            b: prior?.[key] ?? [],
        };
    });
}

function useSearch(id: string, days: number, compare: boolean) {
    const enabled = useAgencyDashboardEnabled();
    const [data, set] = useState<{
        key: string;
        current?: DashboardModel;
        prior?: DashboardModel;
        failed?: boolean;
    }>();
    const [reload, retry] = useState(0);
    const key = id + ':' + days;
    useEffect(() => {
        if (!enabled || !id) return;
        const controller = new AbortController();
        const path = dashboardPortfolioPath(days + 'd', id);
        const load = async (url: string): Promise<DashboardModel> => {
            const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
            if (!response.ok) throw Error();
            return response.json();
        };
        set({ key });
        const previous = compare
            ? load(path + '&period=previous').catch(() => undefined)
            : Promise.resolve(undefined);
        void Promise.all([load(path), previous])
            .then(([current, prior]) => {
                if (!controller.signal.aborted)
                    set({
                        key,
                        current,
                        prior:
                            prior &&
                            ((prior.buckets.length === current.buckets.length &&
                                prior.buckets[prior.buckets.length - 1] < current.buckets[0]) ||
                                (!current.buckets.length &&
                                    prior.analyticsOnly &&
                                    current.analyticsOnly &&
                                    prior.analyticsOnly.buckets[prior.analyticsOnly.buckets.length - 1] <
                                        current.analyticsOnly.buckets[0]))
                                ? prior
                                : undefined,
                    });
            })
            .catch(() => {
                if (!controller.signal.aborted) set({ key, failed: true });
            });
        return () => controller.abort();
    }, [enabled, id, days, key, reload, compare]);
    const result = enabled && data?.key === key ? data : null;
    return { ...result, enabled, retry: () => retry((i) => i + 1) };
}

export function SearchView({
    clients,
    client,
    tasks = [],
    directory = false,
    manage,
    create,
}: {
    clients: ClientProject[];
    client?: ClientProject;
    tasks?: Task[];
    directory?: boolean;
    manage?: () => void;
    create?: (draft?: WorkDraft) => void;
}) {
    const { organization } = useOrganization();
    const { userId } = useCurrentMember();
    const router = useRouter();
    const query = useSearchParams();
    const full = !client && !directory && query.get('view') === 'priorities';
    const [days, changeDays] = useState(query.get('days') === '7' ? 7 : 28);
    const [metric, onMetric] = useState(0);
    const [sort, order] = useState([1, -1]);
    const [taskError, setTaskError] = useState(false);
    const [taskAttempt, reloadTasks] = useState(0);
    const [clientTasks, assign] = useState<Task[] | null>(null);
    const { current, prior, enabled, failed, retry } = useSearch(
        organization?.id ?? '',
        full ? (query.get('days') === '7' ? 7 : 28) : days,
        !directory && !full,
    );
    const id = client?.id;
    useEffect(() => {
        if (!id) return;
        let active = true;
        assign(null);
        setTaskError(false);
        getTasksByClient(id, true)
            .then((items) => {
                if (active) assign(items);
            })
            .catch(() => {
                if (active) setTaskError(true);
            });
        return () => {
            active = false;
        };
    }, [id, taskAttempt]);
    const cards = new Map(current?.cards.map((c) => [c.clientId, c]));
    const card = id ? cards.get(id) : undefined;
    const previous = id ? prior?.cards.find((c) => c.clientId === id) : null;
    const series = id
        ? stats(card?.metrics, card?.series, previous?.series)
        : stats(current?.kpis, current?.kpiSeries, prior?.kpiSeries);
    const rows = clients.map((c, i) => {
        const data = cards.get(c.id);
        return { i, name: c.clientName, ...stats(data?.metrics, data?.series)[metric] };
    });
    function go(page: number, i: number) {
        router.push(page === 1 ? '/workspace/' + encodeURIComponent(clients[i].id) : '/tasks');
    }
    function Logo({ c }: { c: number }) {
        return <Mark client={clients[c]} name={clients[c].clientName} />;
    }
    const base = id ? '/workspace/' + encodeURIComponent(id) : '';
    const view = id ? Math.max(0, sections.indexOf(query.get('studio') ?? '')) : 0;
    const source = !view && id ? query.get('source') : null;
    const panel = source === 'analytics' || source === 'connections' ? source : 'search';
    function visit(i: number, record?: string) {
        if (i === 10) return router.push('/tasks?client=' + encodeURIComponent(id!));
        if (i === 11) return router.push(base + '?tab=deliverables');
        router.push(clientSectionHref(id!, i ? sections[i] : undefined, days, record));
    }
    const tabs = [
        ['Overview', 0],
        ['Strategy', 1],
        ['SEO intelligence', 2],
        ['Content', 6],
        ['Delivery', 11],
    ] as const;
    const open = (id ? (clientTasks ?? []) : tasks.filter((t) => t.assigneeIds?.includes(userId ?? '')))
        .filter((t) => t.status !== 'done')
        .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    const openTask = (t: Task) => router.push('/tasks?task=' + encodeURIComponent(t.id));
    const priorityProps = {
        clients,
        tasks,
        org: organization?.id ?? '',
        userId: userId ?? '',
        model: current,
    };
    if (full && enabled && !current)
        return (
            <div className="approved">
                <section>
                    <div className="title">
                        <h1>Priorities</h1>
                    </div>
                    {failed ? (
                        <div role="alert" className="workspaceNotice">
                            Unable to load search priorities.
                            <button className="action" onClick={retry}>
                                Retry
                            </button>
                        </div>
                    ) : (
                        <article role="status" className="empty">
                            Loading search priorities…
                        </article>
                    )}
                </section>
            </div>
        );
    if (full)
        return (
            <Priorities
                key={priorityProps.org + userId + query.get('client') + query.get('signal')}
                signal={query.get('signal')}
                {...priorityProps}
                full
                clientId={query.get('client') ?? undefined}
            />
        );
    return (
        <div className="approved">
            <section>
                <svg width="0" height="0" style={{ position: 'absolute', width: 0, height: 0 }}>
                    <defs>
                        <linearGradient id="sparkFill" x2="0" y2="1">
                            <stop stopColor="var(--series)" stopOpacity=".24" />
                            <stop offset="1" stopColor="var(--series)" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                </svg>
                <div className={id || directory ? 'title' : 'title overviewTitle'}>
                    <h1>
                        {client ? (
                            <span className="switchClient">
                                <Mark client={client} name={client.clientName} />
                                {client.clientName}
                                <ChevronDown />
                                <select
                                    aria-label="Switch client"
                                    value={id}
                                    onChange={(e) =>
                                        router.push(
                                            panel !== 'search'
                                                ? sourceHref(e.target.value, panel, days)
                                                : clientSectionHref(
                                                      e.target.value,
                                                      view ? sections[view] : undefined,
                                                      days,
                                                  ),
                                        )
                                    }
                                >
                                    {!clients.some((c) => c.id === id) && (
                                        <option value={id}>{client.clientName}</option>
                                    )}
                                    {clients.map((c) => (
                                        <option key={c.id} value={c.id}>
                                            {c.clientName}
                                        </option>
                                    ))}
                                </select>
                            </span>
                        ) : directory ? (
                            'Clients'
                        ) : (
                            'Overview'
                        )}
                    </h1>
                    <div className="push" />
                    {enabled && panel !== 'connections' && (!view || view === 12 || view === 5) && (
                        <div className="range">
                            <Calendar />
                            Last {days} days
                            <ChevronDown />
                            <select
                                aria-label="Date range"
                                value={days}
                                onChange={(e) => changeDays(+e.target.value)}
                            >
                                {[7, 28].map((n) => (
                                    <option key={n} value={n}>
                                        Last {n} days
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}
                    {id && (
                        <div className="portalLaunch">
                            <button className="action" onClick={() => router.push(base + '?tab=portal')}>
                                <Globe />
                                Client portal
                            </button>
                            <button
                                className="action"
                                aria-label="Preview as client"
                                title="Preview as client"
                                onClick={() => router.push('/portal-preview/' + encodeURIComponent(id))}
                            >
                                <ArrowUpRight />
                            </button>
                        </div>
                    )}
                    <Button
                        icon={Plus}
                        onClick={create ? () => create() : () => router.push('/tasks?create=1')}
                    >
                        New task
                    </Button>
                </div>
                {!directory && enabled && current && (
                    <Priorities {...priorityProps} tasks={id ? (clientTasks ?? []) : tasks} clientId={id} />
                )}
                {id && taskError && (
                    <div role="alert" className="workspaceNotice">
                        Unable to load client tasks.
                        <button className="action" onClick={() => reloadTasks((n) => n + 1)}>
                            Retry
                        </button>
                    </div>
                )}
                {id && <ClientNav view={view} change={visit} open={open.length} />}
                {client && view === 13 ? (
                    <ApprovalQueue key={client.id} clientId={client.id} tasks={clientTasks} days={days} />
                ) : client && view !== 0 ? (
                    <WorkspaceSections
                        key={JSON.stringify([
                            client.id,
                            view,
                            query.get('presentation'),
                            query.get('record'),
                        ])}
                        view={view}
                        visit={visit}
                        client={client}
                        record={query.get('record')}
                        presentation={query.get('presentation') === '1'}
                        tasks={clientTasks}
                        create={create}
                        model={current}
                        prior={prior}
                        days={days}
                    >
                        {card && current && current.buckets.length > 0 && (
                            <Graph
                                key={days}
                                stats={series}
                                dates={current.buckets}
                                metric={metric}
                                onMetric={onMetric}
                                currentLabel={current.currentLabel}
                                previousLabel={current.previousLabel}
                            />
                        )}
                    </WorkspaceSections>
                ) : (
                    <>
                        {id && (
                            <div className="sourceTabs">
                                <div className="uiChoice" role="group" aria-label="Client data">
                                    {(['search', 'analytics', 'connections'] as const).map((key, i) => (
                                        <button
                                            key={key}
                                            aria-pressed={panel === key}
                                            onClick={() =>
                                                router.push(
                                                    key === 'search'
                                                        ? clientSectionHref(id, undefined, days)
                                                        : sourceHref(id, key, days),
                                                )
                                            }
                                        >
                                            {['Search Console', 'Analytics', 'Integrations'][i]}
                                        </button>
                                    ))}
                                </div>
                                <button onClick={() => router.push(base + '?tab=insights')}>
                                    Search insights <ArrowUpRight />
                                </button>
                                <button onClick={() => router.push(base + '?tab=keyword-rankings')}>
                                    Keyword rankings <ArrowUpRight />
                                </button>
                            </div>
                        )}
                        {failed && panel !== 'connections' && (
                            <p role="alert">
                                Search performance unavailable. <button onClick={retry}>Retry</button>
                            </p>
                        )}
                        {directory ? (
                            <>
                                <Clients
                                    stats={rows}
                                    Logo={Logo}
                                    Delta={Delta}
                                    Spark={Spark}
                                    fmt={fmt}
                                    go={go}
                                    storageKey={organization?.id + ':' + userId}
                                    days={days}
                                    changeDays={changeDays}
                                />
                                <button className="action" style={{ marginTop: 16 }} onClick={manage}>
                                    <Layers />
                                    Manage clients & planning
                                </button>
                            </>
                        ) : (
                            <>
                                {id && panel === 'connections' ? (
                                    <Connections
                                        key={organization?.id + ':' + id}
                                        id={id}
                                        org={organization?.id ?? ''}
                                        tasks={clientTasks}
                                        days={days}
                                    />
                                ) : id && panel === 'analytics' ? (
                                    <Analytics
                                        id={id}
                                        model={current}
                                        prior={prior}
                                        days={days}
                                        loading={enabled && !current && !failed}
                                    />
                                ) : (
                                    enabled &&
                                    !failed &&
                                    (current && current.buckets.length && (!client || card) ? (
                                        <Graph
                                            key={days}
                                            stats={series}
                                            dates={current.buckets}
                                            metric={metric}
                                            onMetric={onMetric}
                                            currentLabel={current.currentLabel}
                                            previousLabel={current.previousLabel}
                                        />
                                    ) : (
                                        <article>
                                            <p className="empty">
                                                {current
                                                    ? 'No Search Console data for this period.'
                                                    : 'Loading search performance…'}
                                            </p>
                                        </article>
                                    ))
                                )}
                                <div className={id ? 'split' : 'split overviewSplit'}>
                                    {!id ? (
                                        <article>
                                            <h2>
                                                <button onClick={() => router.push('/workspace')}>
                                                    Client performance <ArrowRight />
                                                </button>
                                            </h2>
                                            <div className="list">
                                                <div className="row client head">
                                                    {['Client', labels[metric], 'Change'].map((label, i) => (
                                                        <button
                                                            key={label}
                                                            onClick={() =>
                                                                order([
                                                                    i,
                                                                    sort[0] === i
                                                                        ? -sort[1]
                                                                        : i && metric !== 2
                                                                          ? -1
                                                                          : 1,
                                                                ])
                                                            }
                                                        >
                                                            {label}
                                                            {sort[0] === i &&
                                                                (sort[1] === 1 ? (
                                                                    <ArrowUp />
                                                                ) : (
                                                                    <ChevronDown />
                                                                ))}
                                                        </button>
                                                    ))}
                                                    <span>Trend ({days} days)</span>
                                                </div>
                                                {rows
                                                    .filter((r) => cards.has(clients[r.i].id))
                                                    .sort((a, b) => {
                                                        if (!sort[0])
                                                            return sort[1] * a.name.localeCompare(b.name);
                                                        const key = sort[0] === 1 ? 'value' : 'delta';
                                                        const x = a[key],
                                                            y = b[key];
                                                        return x == null
                                                            ? Number(y != null)
                                                            : y == null
                                                              ? -1
                                                              : sort[1] * (x - y);
                                                    })
                                                    .map(({ name, i, a, value, delta }) => (
                                                        <button
                                                            key={i}
                                                            className="row client"
                                                            onClick={() => go(1, i)}
                                                        >
                                                            <span className="flex">
                                                                <Logo c={i} />
                                                                {name}
                                                            </span>
                                                            <span>
                                                                {value == null
                                                                    ? '—'
                                                                    : metric === 3
                                                                      ? (100 * value).toFixed(1) + '%'
                                                                      : fmt(value)}
                                                            </span>
                                                            <Delta value={delta} position={metric === 2} />
                                                            <Spark a={a} reverse={metric === 2} />
                                                        </button>
                                                    ))}
                                                {!cards.size && (
                                                    <p className="empty">
                                                        {enabled && !current && !failed
                                                            ? 'Loading clients…'
                                                            : 'No connected clients.'}
                                                    </p>
                                                )}
                                            </div>
                                        </article>
                                    ) : (
                                        <article>
                                            <h2>Campaign</h2>
                                            {tabs.slice(1).map(([name, tab]) => (
                                                <button
                                                    className="row wide"
                                                    key={tab}
                                                    onClick={() => visit(tab)}
                                                >
                                                    <span className="grow">{name}</span>
                                                    <ChevronRight />
                                                </button>
                                            ))}
                                        </article>
                                    )}
                                    <article>
                                        <h2>
                                            <button
                                                onClick={() =>
                                                    router.push(
                                                        id ? base + '?tab=tasks' : '/tasks?filter=mine',
                                                    )
                                                }
                                            >
                                                {id ? 'Open tasks' : 'My tasks'}
                                                <ArrowRight />
                                            </button>
                                        </h2>
                                        <div className="list">
                                            {open.slice(0, 5).map((t) => (
                                                <div className="row" key={t.id}>
                                                    <button
                                                        className="check"
                                                        aria-label={'Open ' + t.title}
                                                        onClick={() => openTask(t)}
                                                    >
                                                        <Square />
                                                    </button>
                                                    <button className="grow" onClick={() => openTask(t)}>
                                                        {t.title}
                                                    </button>
                                                    <span className="due">
                                                        {t.dueDate
                                                            ? new Date(
                                                                  t.dueDate + 'T12:00',
                                                              ).toLocaleDateString('en-US', {
                                                                  month: 'short',
                                                                  day: 'numeric',
                                                              })
                                                            : '—'}
                                                    </span>
                                                    <span className={'tag ' + t.priority}>
                                                        <Flag />
                                                        <span>{t.priority}</span>
                                                    </span>
                                                </div>
                                            ))}
                                            {!open.length && (
                                                <p className="empty">
                                                    {id && !clientTasks
                                                        ? taskError
                                                            ? 'Task data unavailable.'
                                                            : 'Loading tasks…'
                                                        : 'No tasks in this view.'}
                                                </p>
                                            )}
                                        </div>
                                    </article>
                                </div>
                            </>
                        )}
                    </>
                )}
            </section>
        </div>
    );
}
