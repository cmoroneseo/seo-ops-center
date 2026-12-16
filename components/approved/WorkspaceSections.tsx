'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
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
    type WorkDraft,
} from '@/lib/dashboard/workflow';
import { Progress } from './ClientNav';
import type { ReportSectionsField } from '@/lib/reports/blocks';
import { analyticsFor, measurementIssue, searchComparisonGap } from '@/lib/dashboard/sources';
import { eventSummary } from '@/lib/dashboard/events';
import { Deck } from '../portal/CampaignDeck';
import { Competitors, Visibility, Recommendations } from './Intelligence';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { canEditContent } from '@/lib/content/access';
import { Studio } from './Studio';
import { AuditCrawlStatus, AuditEmptyState, AuditRunButton, AuditScore } from './TechnicalAudit';
import { siteCrawlPollAction } from '@/lib/site-inventory/run-status';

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
    'approvals',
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
    reports: {
        id: string;
        client_id: string;
        title: string;
        report_month: string;
        status: string;
        sections?: ReportSectionsField;
        organization_id?: string;
    }[];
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
    create?: (draft?: WorkDraft) => void;
    model?: DashboardModel;
    prior?: DashboardModel;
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
    prior,
    children,
    days,
}: Props) {
    const router = useRouter();
    const [data, set] = useState<Resource>();
    const [error, fail] = useState(false);
    const [attempt, retry] = useState(0);
    const [requestedCategory, filter] = useState(view === 2 ? (record ?? '') : '');
    const editable = canEditContent(useCurrentMember().role);
    const [present, toggle] = useState(view === 1 && !!presentation);
    const [starting, setStarting] = useState(false);
    const [startError, setStartError] = useState('');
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
        async function topicsForClient() {
            const topics = await getTopicalMapByClient(client.id, true);
            if (topics.map && (topics.map.organizationId !== org || topics.map.clientId !== client.id))
                throw Error();
            return topics;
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
                case 3:
                case 4:
                case 5: {
                    const [topics, inventory, ai] = await Promise.all([
                        topicsForClient().catch(() => undefined),
                        view === 5
                            ? read<SiteInventoryPayload>('/api/site-inventory?clientId=' + id).catch(
                                  () => undefined,
                              )
                            : undefined,
                        view === 4
                            ? read<AiSearchCardModel>(
                                  '/api/integrations/google/gsc/ai-search?clientId=' + id,
                              ).catch(() => undefined)
                            : undefined,
                    ]);
                    return { topics, inventory, ai };
                }
                case 12:
                    return {
                        reports: (
                            await read<Reports>(
                                '/api/reports?orgId=' + encodeURIComponent(org) + '&clientId=' + id,
                            )
                        ).reports.filter(
                            (r) =>
                                r.client_id === client.id &&
                                (!r.organization_id || r.organization_id === org),
                        ),
                    };
                default:
                    return { topics: await topicsForClient() };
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
    const refreshAudit = useCallback(() => retry((n) => n + 1), []);
    const activeRun = view === 2 ? data?.inventory?.activeRun : undefined;
    const activeRunId = activeRun?.id;
    useEffect(() => {
        if (!activeRunId) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let stopped = false;
        let lastKickAt = -Infinity;
        async function poll() {
            if (stopped) return;
            if (!document.hidden) await check().catch(() => undefined);
            if (!stopped) timer = setTimeout(poll, 4_000);
        }
        async function check() {
            const response = await fetch('/api/site-inventory?clientId=' + id, { cache: 'no-store' }).catch(
                () => undefined,
            );
            const latest = response?.ok ? ((await response.json()) as SiteInventoryPayload) : undefined;
            if (latest) {
                set((current) => ({ ...current, inventory: latest }));
                const now = Date.now();
                if (siteCrawlPollAction(latest.activeRun, true, now, lastKickAt) === 'kick' && latest.activeRun) {
                    lastKickAt = now;
                    // Resume a stalled crawl the same way the Site pages screen does.
                    void fetch('/api/site-crawl/runs/' + latest.activeRun.id + '/process', {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ clientId: client.id }),
                    }).catch(() => undefined);
                }
                if (!latest.activeRun) stopped = true;
            }
        }
        timer = setTimeout(poll, 4_000);
        return () => {
            stopped = true;
            clearTimeout(timer);
        };
    }, [activeRunId, client.id, id]);
    const startCrawl = async () => {
        setStarting(true);
        setStartError('');
        try {
            const response = await fetch('/api/site-crawl/runs', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ clientId: client.id, urlLimit: 200 }),
            });
            const body = (await response.json().catch(() => ({}))) as { error?: string };
            if (!response.ok) throw Error(body.error || 'Unable to start the crawl. Try again.');
            refreshAudit();
        } catch (reason) {
            setStartError(reason instanceof Error ? reason.message : 'Unable to start the crawl. Try again.');
        } finally {
            setStarting(false);
        }
    };
    const { ga, dates: gaDates } = analyticsFor(model, client.id);
    const previousGa = analyticsFor(prior, client.id).ga;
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
    const inventory = data?.inventory;
    const category = health?.categories.some((c) => c.key === requestedCategory) ? requestedCategory : '';
    const ai = data?.ai;
    const campaign = () => tab(campaignWorkspaceEnabled() ? 'campaign-workspace' : 'campaign');
    const queue = () => router.push(prioritiesHref(client.id, days));
    const ctx = {
        client,
        records: data?.topics?.records ?? [],
        visit,
        tab,
        tasks,
        create: editable ? create : undefined,
    };
    const gap = searchComparisonGap(card);
    const delta = gap ? null : card?.metrics.clicks.change;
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
                            ? (gap ? gap + '. ' : '') + 'No comparable click data for this period.'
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
                {ga?.mapped && !ga.unavailable && (
                    <article className="pReport">
                        <h2>Google Analytics 4 · {gaDates?.currentLabel}</h2>
                        <p>
                            Organic sessions ·{' '}
                            {ga.metrics.organicSessions.value?.toLocaleString('en-US') ?? '—'} &nbsp; · &nbsp;
                            Key events across all channels ·{' '}
                            {ga.metrics.keyEvents.value?.toLocaleString('en-US') ?? '—'}
                        </p>
                        <p>
                            {ga.series.organicSessions.filter((n) => n != null).length} of {days} days with
                            organic session data
                        </p>
                    </article>
                )}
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
                            onClick={() => visit(13)}
                        >
                            Approvals
                        </button>
                        <button className="evidence" onClick={() => router.push(reportLibraryHref(client.id))}>
                            Report builder <ArrowUpRight />
                        </button>
                    </h2>
                    {data.reports?.map((r) => {
                        const snapshot = eventSummary(r.sections, r.report_month);
                        return (
                            <button
                                key={r.id}
                                className="record"
                                onClick={() => router.push('/reports/' + encodeURIComponent(r.id))}
                            >
                                <FileText />
                                <span className="grow">
                                    <strong>{r.title}</strong>
                                    {snapshot && <small className="block">{snapshot}</small>}
                                </span>
                                <small>
                                    {r.report_month} · {r.status}
                                </small>
                                <ChevronRight />
                            </button>
                        );
                    })}
                    {!data.reports?.length && <p className="empty">No saved reports for this client.</p>}
                </article>
            </div>
        );
    return (
        <div
            className={
                view >= 3 && view <= 5 ? 'workspace intel' : present ? 'workspace campaignPrint' : 'workspace'
            }
        >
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
                    <>
                    <button className="action" onClick={campaign}>
                        <SlidersHorizontal />
                        Open campaign
                    </button>
                    <button className="action" onClick={() => tab('campaign')}>
                        Monthly work
                    </button>
                    </>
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
            {view === 2 && inventory && !inventory.latestCompletedRun && (
                <AuditEmptyState
                    inventory={inventory}
                    startError={startError}
                    action={
                        editable && (
                            <AuditRunButton
                                again={false}
                                disabled={starting}
                                onClick={() => void startCrawl()}
                            />
                        )
                    }
                />
            )}
            {view === 2 && health && inventory?.latestCompletedRun && (
                <>
                    <AuditCrawlStatus
                        inventory={inventory}
                        startError={startError}
                        action={
                            editable && (
                                <AuditRunButton
                                    again
                                    disabled={starting || !!inventory.activeRun}
                                    onClick={() => void startCrawl()}
                                />
                            )
                        }
                    />
                    <div className="duo audit">
                        <article>
                            <h2>Site health</h2>
                            <AuditScore health={health} />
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
                                        {editable &&
                                            c.deductions.length > 0 &&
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
            {view >= 3 && view <= 5 && (!data.topics || (view === 5 && !health)) && (
                <div role="alert" className="workspaceNotice">
                    {(!data.topics ? 'Topical map unavailable. ' : '') +
                        (view === 5 && !health ? 'Crawl findings unavailable.' : '')}
                    <button className="action" onClick={() => retry((n) => n + 1)}>
                        Retry
                    </button>
                </div>
            )}
            {view === 3 && <Competitors ctx={ctx} rivals={data.topics?.map?.seedInput?.rivals ?? []} />}
            {view === 4 && <Visibility ctx={ctx} ai={ai} retry={() => retry((n) => n + 1)} />}
            {view === 5 && (
                <Recommendations
                    ctx={ctx}
                    card={card}
                    health={health}
                    days={days}
                    evidence={measurementIssue(ga, days, previousGa)}
                />
            )}
        </div>
    );
}
