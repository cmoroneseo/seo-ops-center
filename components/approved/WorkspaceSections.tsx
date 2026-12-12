'use client';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, ChevronRight, Printer, Sparkles, FileText, SlidersHorizontal } from 'lucide-react';
import type { CampaignPlan, ClientProject, Task, SiteInventoryPayload } from '@/lib/types';
import type { DashboardModel } from '@/lib/agency-dashboard/portfolio';
import type { AiSearchCardModel } from '@/lib/gsc/ai-card';
import { getCampaignPlanFull } from '@/lib/supabase/campaign-plans';
import { getTopicalMapByClient } from '@/lib/supabase/topical-map';
import { campaignWorkspaceEnabled } from '@/lib/campaign-workspace/flag';
import {
    auditDraft,
    linkedWork,
    prioritiesHref,
    reportLibraryHref,
    type AuditDraft,
} from '@/lib/dashboard/workflow';
import { Progress } from './ClientNav';
import { Deck } from '../portal/CampaignDeck';
import { Studio } from './Studio';

export const sections = [
    'overview',
    'strategy',
    'audit',
    'competitors',
    'ai',
    'recommendations',
    'planner',
    'keywords',
    'map',
    'briefs',
    'tasks',
    'deliverables',
    'reports',
];
const titles = [
    '',
    'Campaign strategy',
    'Technical audit',
    'Competitor intelligence',
    'AI search visibility',
    'Recommendations',
];
type Reports = {
    reports: { id: string; client_id: string; title: string; report_month: string; status: string }[];
};
type Resource = {
    plan?: CampaignPlan | null;
    inventory?: SiteInventoryPayload;
    ai?: AiSearchCardModel;
    topics?: Awaited<ReturnType<typeof getTopicalMapByClient>>;
    reports?: Reports['reports'];
};
type Props = {
    view: number;
    client: ClientProject;
    record: string | null;
    presentation?: boolean;
    visit: (i: number, id?: string) => void;
    tasks: Task[] | null;
    create?: (draft?: AuditDraft) => void;
    model?: DashboardModel;
    children: ReactNode;
    days: number;
};
export function WorkspaceSections({
    view,
    client,
    record,
    presentation,
    visit,
    tasks,
    create,
    model,
    children,
    days,
}: Props) {
    const router = useRouter();
    const [data, set] = useState<Resource>();
    const [error, fail] = useState(false);
    const [attempt, retry] = useState(0);
    const [category, filter] = useState('');
    const [present, toggle] = useState(view === 1 && !!presentation);
    const id = encodeURIComponent(client.id),
        org = client.organizationId;
    const tab = (key: string) => router.push('/workspace/' + id + '?tab=' + key);
    useEffect(() => {
        const controller = new AbortController();
        async function read<T>(url: string): Promise<T> {
            const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
            if (!response.ok) throw Error();
            return response.json();
        }
        async function load(): Promise<Resource> {
            switch (view) {
                case 1: {
                    const plan = await getCampaignPlanFull(client.id);
                    if (plan && (plan.organizationId !== org || plan.clientId !== client.id)) throw Error();
                    return { plan };
                }
                case 2:
                    return {
                        inventory: await read<SiteInventoryPayload>('/api/site-inventory?clientId=' + id),
                    };
                case 4:
                    return {
                        ai: await read<AiSearchCardModel>(
                            '/api/integrations/google/gsc/ai-search?clientId=' + id,
                        ),
                    };
                case 5:
                    return {};
                case 12:
                    return {
                        reports: (
                            await read<Reports>(
                                '/api/reports?orgId=' + encodeURIComponent(org) + '&clientId=' + id,
                            )
                        ).reports.filter((r) => r.client_id === client.id),
                    };
                default: {
                    const topics = await getTopicalMapByClient(client.id);
                    if (
                        topics.map &&
                        (topics.map.organizationId !== org || topics.map.clientId !== client.id)
                    )
                        throw Error();
                    return { topics };
                }
            }
        }
        fail(false);
        load()
            .then((value) => {
                if (!controller.signal.aborted) set(value);
            })
            .catch(() => {
                if (!controller.signal.aborted) fail(true);
            });
        return () => controller.abort();
    }, [client.id, id, org, view, attempt]);
    const card = model?.cards.find((c) => c.clientId === client.id);
    const plan = data?.plan;
    const phases = plan?.phases ?? [];
    const dates = phases
        .flatMap((p) => [p.startDate, p.endDate])
        .filter((s): s is string => !!s)
        .sort();
    const start = Date.parse(dates[0]),
        end = Date.parse(dates[dates.length - 1]) + 86400000;
    const health = data?.inventory?.health;
    const ai = data?.ai;
    const campaign = () => tab(campaignWorkspaceEnabled() ? 'campaign-workspace' : 'campaign');
    const queue = () => router.push(prioritiesHref(client.id, days));
    const changes = [
        ['clicks', 'Organic clicks'],
        ['impressions', 'Impressions'],
        ['position', 'Average position'],
    ] as const;
    const findings = changes.filter(([key]) => {
        const change = card?.metrics[key]?.change;
        return !card?.changeNote && change != null && (key === 'position' ? change > 0 : change < 0);
    });
    const delta = card?.changeNote ? null : card?.metrics.clicks.change;
    const open = tasks?.filter((t) => t.status !== 'done') ?? [];
    if (error)
        return (
            <article role="alert">
                <p className="empty">
                    {view === 4
                        ? 'Google AI Search is unavailable for this client.'
                        : 'Unable to load this section.'}{' '}
                    <button className="action" onClick={() => retry((n) => n + 1)}>
                        Retry
                    </button>
                </p>
            </article>
        );
    if (!data)
        return (
            <article aria-busy="true">
                <p className="empty" role="status">
                    Loading client data…
                </p>
            </article>
        );
    if (view >= 6 && view <= 9 && data.topics)
        return <Studio {...data.topics} {...{ view, visit, record, tab, tasks }} />;
    if (view === 12)
        return (
            <div className="workspace reportSheet">
                <div className="pTitle">
                    <div>
                        <h1>Search report</h1>
                        <p>
                            {client.clientName} · {model?.currentLabel ?? 'Search Console'}
                        </p>
                    </div>
                    <button
                        className="action"
                        onClick={() =>
                            router.push(
                                '/workspace/' +
                                    id +
                                    '?tab=overview&studio=strategy&presentation=1&days=' +
                                    days,
                            )
                        }
                    >
                        Campaign presentation <ArrowUpRight />
                    </button>
                    <button className="action primary" onClick={() => window.print()}>
                        <Printer />
                        Print / PDF
                    </button>
                </div>
                <article className="pReport">
                    <h2>Performance summary</h2>
                    <p>
                        {delta == null
                            ? 'No comparable click data for this period.'
                            : delta === 0
                              ? 'Organic clicks were unchanged.'
                              : 'Organic clicks ' +
                                (delta < 0 ? 'fell ' : 'rose ') +
                                Math.abs(delta * 100).toFixed(1) +
                                '% compared with the previous ' +
                                days +
                                ' days.'}
                    </p>
                </article>
                {children || (
                    <article>
                        <p className="empty">Search performance is unavailable for this period.</p>
                    </article>
                )}
                <article className="reportLinks">
                    <h2>
                        Client reports
                        <button
                            className="push evidence"
                            onClick={() => router.push(reportLibraryHref(client.id))}
                        >
                            Report builder <ArrowUpRight />
                        </button>
                    </h2>
                    {data.reports?.map((r) => (
                        <button
                            key={r.id}
                            className="record"
                            onClick={() => router.push('/reports/' + encodeURIComponent(r.id))}
                        >
                            <FileText />
                            <strong className="grow">{r.title}</strong>
                            <small>
                                {r.report_month} · {r.status}
                            </small>
                            <ChevronRight />
                        </button>
                    ))}
                    {!data.reports?.length && <p className="empty">No saved reports for this client.</p>}
                </article>
            </div>
        );
    return (
        <div className={present ? 'workspace campaignPrint' : 'workspace'}>
            <div className="moduleHead">
                <div>
                    <h2>{titles[view]}</h2>
                    <p>
                        {
                            [
                                null,
                                plan?.title ?? client.clientName,
                                client.domain ?? client.clientName,
                                'Rivals from the client’s topical map',
                                'Google Search Console · AI Search',
                                model?.currentLabel,
                            ][view]
                        }
                    </p>
                </div>
                {view === 1 ? (
                    <button className="action" onClick={campaign}>
                        <SlidersHorizontal />
                        Edit plan
                    </button>
                ) : view === 5 ? (
                    <button className="action" onClick={queue}>
                        Review priorities <ChevronRight />
                    </button>
                ) : (
                    <button className="action" onClick={() => visit(5)}>
                        <Sparkles />
                        Recommendations <ChevronRight />
                    </button>
                )}
            </div>
            {view === 1 && (
                <>
                    <div className="duo plan">
                        <article>
                            <h2>
                                Campaign goals
                                <button className="push evidence" onClick={campaign}>
                                    Open plan <ArrowUpRight />
                                </button>
                            </h2>
                            <div className="goals">
                                {plan?.goals?.map((g) => (
                                    <div key={g.id}>
                                        <div className="flex">
                                            {g.title}
                                            <small className="push">{g.status.replaceAll('_', ' ')}</small>
                                        </div>
                                        {g.description && <small>{g.description}</small>}
                                    </div>
                                ))}
                                {plan?.kpis?.map((k) => (
                                    <div key={k.id}>
                                        <div className="flex">
                                            {k.metricName}
                                            <b className="push">{k.targetValue ?? '—'}</b>
                                        </div>
                                        {k.targetValue != null &&
                                            k.targetValue > 0 &&
                                            k.baselineValue != null && (
                                                <Progress value={(100 * k.baselineValue) / k.targetValue} />
                                            )}
                                        <small>
                                            Baseline {k.baselineValue ?? '—'} · Target {k.targetValue ?? '—'}{' '}
                                            {k.targetDate}
                                        </small>
                                    </div>
                                ))}
                            </div>
                            {!plan?.goals?.length && !plan?.kpis?.length && (
                                <p className="empty">No campaign goals recorded.</p>
                            )}
                        </article>
                        <article>
                            <h2>
                                Campaign roadmap
                                <button className="push evidence" onClick={() => toggle(!present)}>
                                    {present ? 'Exit presentation' : 'Present campaign'} <ArrowUpRight />
                                </button>
                            </h2>
                            <div className="road">
                                {dates.length > 0 && (
                                    <div>
                                        <span>Phase</span>
                                        <span>{dates[0].slice(0, 7)}</span>
                                        <span />
                                        <span>{dates.at(-1)?.slice(0, 7)}</span>
                                    </div>
                                )}
                                {phases.map((p) => (
                                    <div key={p.id}>
                                        <span>
                                            {p.name}
                                            <small>{p.status.replaceAll('_', ' ')}</small>
                                        </span>
                                        {p.startDate && p.endDate ? (
                                            <span className="track" title={p.startDate + ' – ' + p.endDate}>
                                                <b
                                                    style={{
                                                        left:
                                                            (100 * (Date.parse(p.startDate) - start)) /
                                                                (end - start) +
                                                            '%',
                                                        width:
                                                            (100 *
                                                                (Date.parse(p.endDate) +
                                                                    86400000 -
                                                                    Date.parse(p.startDate))) /
                                                                (end - start) +
                                                            '%',
                                                        background: 'var(--brand)',
                                                    }}
                                                />
                                            </span>
                                        ) : (
                                            <span>Undated</span>
                                        )}
                                    </div>
                                ))}
                            </div>
                            {!phases.length && <p className="empty">No phases scheduled.</p>}
                        </article>
                    </div>
                    {present && (
                        <Deck
                            name={client.clientName + ' · Staff presentation'}
                            agency={client.clientName}
                            slides={[
                                {
                                    heading: 'Organic growth strategy',
                                    body: <p>{plan?.title || client.clientName}</p>,
                                },
                                {
                                    heading: 'What success looks like',
                                    body: plan?.kpis?.length ? (
                                        <div className="slideCols">
                                            {plan.kpis.slice(0, 3).map((k) => (
                                                <div key={k.id}>
                                                    <strong>{k.metricName}</strong>
                                                    <b>{k.targetValue ?? '—'}</b>
                                                    <small>Baseline · {k.baselineValue ?? '—'}</small>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <p>No campaign targets recorded.</p>
                                    ),
                                },
                                {
                                    heading: 'Campaign roadmap',
                                    body: phases.length ? (
                                        <div className="slideCols">
                                            {phases.slice(0, 3).map((p) => (
                                                <div key={p.id}>
                                                    <small>
                                                        {p.startDate} {p.endDate}
                                                    </small>
                                                    <strong>{p.name}</strong>
                                                    <p>{p.objective}</p>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <p>No phases scheduled.</p>
                                    ),
                                },
                                {
                                    heading: 'Campaign goals',
                                    body: (
                                        <div className="slideCols">
                                            {plan?.goals?.length ? (
                                                plan.goals.slice(0, 3).map((g) => (
                                                    <div key={g.id}>
                                                        <strong>{g.title}</strong>
                                                        <p>{g.status.replaceAll('_', ' ')}</p>
                                                    </div>
                                                ))
                                            ) : (
                                                <p>No goals recorded.</p>
                                            )}
                                        </div>
                                    ),
                                },
                                {
                                    heading: 'What happens next',
                                    body: (
                                        <p>
                                            {plan?.targetReviewDate
                                                ? 'Review the campaign on ' + plan.targetReviewDate
                                                : phases.find((p) => p.objective)?.objective ||
                                                  'Confirm the next review date with your team.'}
                                        </p>
                                    ),
                                },
                            ]}
                        />
                    )}
                    {!present && (
                        <article>
                            <h2>
                                Open client tasks
                                <button className="push evidence" onClick={() => visit(10)}>
                                    All tasks <ArrowUpRight />
                                </button>
                            </h2>
                            {open.slice(0, 6).map((t) => (
                                <button
                                    className="record"
                                    key={t.id}
                                    onClick={() => router.push('/tasks?task=' + encodeURIComponent(t.id))}
                                >
                                    <span className="grow">{t.title}</span>
                                    <small>{t.dueDate}</small>
                                    <ChevronRight />
                                </button>
                            ))}
                            {!open.length && (
                                <p className="empty">{tasks ? 'No open tasks.' : 'Tasks unavailable.'}</p>
                            )}
                        </article>
                    )}
                </>
            )}
            {view === 2 && health && (
                <>
                    <div className="duo audit">
                        <article>
                            <h2>Site health</h2>
                            <div
                                className="gauge"
                                style={{ '--score': (health.score ?? 0) + '%' } as CSSProperties}
                            >
                                <div>
                                    <b>{health.score ?? '—'}</b>
                                    <small>out of 100</small>
                                </div>
                            </div>
                            <p className="foot">
                                {health.provisional
                                    ? 'Provisional score'
                                    : health.score == null
                                      ? 'No completed crawl'
                                      : 'Latest retained crawl'}
                            </p>
                        </article>
                        <article>
                            <h2>
                                Crawl overview
                                <button className="push evidence" onClick={() => tab('inventory')}>
                                    Site inventory <ArrowUpRight />
                                </button>
                            </h2>
                            <div className="meters">
                                {health.categories.map((c) => (
                                    <div key={c.key}>
                                        <span>{c.label}</span>
                                        <b>{c.points ?? '—'}</b>
                                        <Progress value={(100 * (c.points ?? 0)) / c.maxPoints} />
                                        <small>of {c.maxPoints}</small>
                                    </div>
                                ))}
                            </div>
                        </article>
                    </div>
                    <article>
                        <h2>
                            Issues
                            <select
                                className="compact push"
                                aria-label="Category"
                                value={category}
                                onChange={(e) => filter(e.target.value)}
                            >
                                <option value="">All categories</option>
                                {health.categories.map((c) => (
                                    <option key={c.key} value={c.key}>
                                        {c.label}
                                    </option>
                                ))}
                            </select>
                        </h2>
                        {health.categories
                            .filter((c) => !category || c.key === category)
                            .map((c) => {
                                const task = linkedWork(tasks ?? [], client.id, 'audit-' + c.key);
                                return (
                                    <div key={c.key} className="record auditIssue">
                                        <details className="grow">
                                            <summary>
                                                {c.label} · {c.deductions.length} affected URL
                                                {c.deductions.length === 1 ? '' : 's'}
                                            </summary>
                                            {c.deductions.map((d) => (
                                                <p key={d.pageId}>
                                                    {d.url} · {d.reasons.join(', ')}
                                                </p>
                                            ))}
                                        </details>
                                        {task && (
                                            <button
                                                className="action"
                                                onClick={() =>
                                                    router.push('/tasks?task=' + encodeURIComponent(task.id))
                                                }
                                            >
                                                {task.status === 'done' ? 'Completed task' : 'View task'}
                                            </button>
                                        )}
                                        {c.deductions.length > 0 &&
                                            (!task || task.status === 'done') &&
                                            create && (
                                                <button
                                                    className="action"
                                                    disabled={!tasks}
                                                    onClick={() => create(auditDraft(client.id, c))}
                                                >
                                                    New task
                                                </button>
                                            )}
                                    </div>
                                );
                            })}
                        {health.limitations.map((s) => (
                            <p key={s} className="foot">
                                {s}
                            </p>
                        ))}
                    </article>
                </>
            )}
            {view === 3 && (
                <div className="duo">
                    <article>
                        <h2>Competitors</h2>
                        {data.topics?.map?.seedInput?.rivals?.map((r, i) => (
                            <div key={i} className="record">
                                {r}
                            </div>
                        ))}
                        {!data.topics?.map?.seedInput?.rivals?.length && (
                            <p className="empty">No rivals saved in this topical map.</p>
                        )}
                        <button className="action" onClick={() => tab('topical-map')}>
                            Open topical map
                        </button>
                    </article>
                    <article>
                        <h2>
                            Target keywords
                            <button className="push evidence" onClick={() => visit(7)}>
                                Research <ArrowUpRight />
                            </button>
                        </h2>
                        {data.topics?.records
                            .filter((r) => r.targetQuery)
                            .slice(0, 8)
                            .map((r) => (
                                <button key={r.id} className="record" onClick={() => visit(9, r.id)}>
                                    {r.targetQuery}
                                    <small className="push">{r.searchVolumeMonthly ?? '—'} / mo</small>
                                </button>
                            ))}
                        <p className="foot">Competitor keyword overlap is unavailable.</p>
                    </article>
                </div>
            )}
            {view === 4 &&
                (ai?.state === 'ready' ? (
                    <>
                        <div className="duo">
                            <article>
                                <h2>Google AI Search</h2>
                                {[
                                    ['Clicks', ai.clicks],
                                    ['Impressions', ai.impressions],
                                    ['CTR', ai.ctr == null ? '—' : (ai.ctr * 100).toFixed(2) + '%'],
                                ].map(([k, v]) => (
                                    <div key={k} className="record">
                                        {k}
                                        <b className="push">{v}</b>
                                    </div>
                                ))}
                                <p className="foot">
                                    {ai.range.start} – {ai.range.end} · {ai.daysSynced} of {ai.daysExpected}{' '}
                                    days synced
                                </p>
                            </article>
                            <article>
                                <h2>Monthly clicks</h2>
                                {ai.months.map((m) => (
                                    <div key={m.month} className="record">
                                        <span>{m.month}</span>
                                        <Progress
                                            value={
                                                (100 * (m.clicks ?? 0)) /
                                                Math.max(1, ...ai.months.map((n) => n.clicks ?? 0))
                                            }
                                        />
                                        <b>{m.clicks ?? '—'}</b>
                                    </div>
                                ))}
                            </article>
                        </div>
                        <article>
                            <h2>Landing pages</h2>
                            {ai.pages.map((p) => (
                                <div className="record" key={p.page}>
                                    <span className="grow">{p.page}</span>
                                    <b>{p.clicks} clicks</b>
                                    <small>{p.impressions} impressions</small>
                                </div>
                            ))}
                        </article>
                    </>
                ) : (
                    <article>
                        <p className="empty">
                            Google AI Search data is unavailable.{' '}
                            <button className="action" onClick={() => tab('integrations')}>
                                Check integrations
                            </button>
                        </p>
                    </article>
                ))}
            {view === 5 && (
                <article>
                    <h2>Search performance</h2>
                    {findings.map(([key, label]) => (
                        <div key={key} className="record rec">
                            <Sparkles />
                            <div className="grow">
                                <strong>
                                    {label} {key === 'position' ? 'worsened' : 'fell'} by{' '}
                                    {Math.abs(card!.metrics[key].change! * 100).toFixed(1)}%
                                </strong>
                                <p>
                                    {card?.metrics[key].previous} → {card?.metrics[key].value}
                                </p>
                            </div>
                            <button
                                className="action"
                                onClick={() => router.push(prioritiesHref(client.id, days, key))}
                            >
                                Review evidence
                            </button>
                        </div>
                    ))}
                    {!findings.length && (
                        <p className="empty">
                            {card
                                ? 'No measured declines for this period.'
                                : 'No comparable search data available.'}
                        </p>
                    )}
                </article>
            )}
        </div>
    );
}
