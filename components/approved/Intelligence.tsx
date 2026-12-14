'use client';
import { useState, type ReactNode } from 'react';
import { searchComparisonGap, sourceHref } from '@/lib/dashboard/sources';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, Plus, ListChecks, FileText, Activity, TrendingDown } from 'lucide-react';
import type { Task, ClientProject, SiteInventoryPayload, TopicalMapRecord } from '@/lib/types';
import type { AiSearchCardModel } from '@/lib/gsc/ai-card';
import type { DashboardModel } from '@/lib/agency-dashboard/portfolio';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { canEditContent } from '@/lib/content/access';
import {
    auditDraft,
    linkedWork,
    priorityTags,
    prioritiesHref,
    type WorkDraft,
} from '@/lib/dashboard/workflow';
import {
    compareRanks,
    domainName,
    normalize,
    observations,
    summarize,
    needsBrief,
    type Mode,
    type Observation,
    type Snapshot,
} from '@/lib/dashboard/intelligence';

type Context = {
    client: ClientProject;
    records: TopicalMapRecord[];
    tasks: Task[] | null;
    visit: (i: number, id?: string) => void;
    tab: (key: string) => void;
    create?: (draft: WorkDraft) => void;
};
const fmt = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('en-US'));
const pct = (n: number) => Number(n.toFixed(1)) + '%';
const colors = ['var(--series)', 'var(--violet)', 'var(--teal)', 'var(--warning)', 'var(--danger)'];

function Trend({
    groups,
    percent = false,
}: {
    groups: { name: string; points: { date: string; value: number | null }[] }[];
    percent?: boolean;
}) {
    const dates = [...new Set(groups.flatMap((g) => g.points.map((p) => p.date)))].sort();
    const [selected, select] = useState('');
    const current = dates.includes(selected) ? selected : dates.at(-1);
    const peak = percent ? 100 : Math.max(1, ...groups.flatMap((g) => g.points.map((p) => p.value ?? 0)));
    const x = (i: number) => (dates.length === 1 ? 300 : 8 + (584 * i) / (dates.length - 1));
    const y = (v: number) => 146 - (136 * v) / peak;
    if (!current) return <p className="empty">No observations yet.</p>;
    return (
        <div className="intelPlot">
            <div className="intelLegend">
                {groups.map((g, i) => {
                    const val = g.points.find((p) => p.date === current)?.value;
                    return (
                        <span key={g.name}>
                            <i style={{ background: colors[i] }} />
                            {g.name} <b>{val == null ? '—' : percent ? pct(val) : fmt(val)}</b>
                        </span>
                    );
                })}
            </div>
            <svg
                viewBox="0 0 600 158"
                aria-hidden="true"
                onPointerMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    select(
                        dates[
                            Math.round(
                                Math.min(
                                    1,
                                    Math.max(0, (((e.clientX - rect.left) * 600) / rect.width - 8) / 584),
                                ) *
                                    (dates.length - 1),
                            )
                        ],
                    );
                }}
            >
                {[0, 1, 2, 3, 4].map((i) => (
                    <path
                        key={i}
                        d={'M8 ' + (10 + i * 34) + 'H592'}
                        stroke="var(--border)"
                        strokeDasharray="4 4"
                    />
                ))}
                <path
                    d={'M' + x(dates.indexOf(current)) + ' 5v148'}
                    stroke="var(--prototype-muted)"
                    strokeDasharray="3 4"
                />
                {groups.map((g, i) => {
                    const byDate = new Map(g.points.map((p) => [p.date, p.value]));
                    const points = dates.map((d) => byDate.get(d));
                    return (
                        <g key={g.name} fill={colors[i]}>
                            <path
                                stroke={colors[i]}
                                strokeLinejoin="round"
                                strokeWidth={3}
                                fill="none"
                                d={points
                                    .map((v, j) =>
                                        v == null
                                            ? ''
                                            : (points[j - 1] == null ? 'M' : 'L') + x(j) + ' ' + y(v),
                                    )
                                    .join(' ')}
                            />
                            {points.map((v, j) =>
                                v == null ? null : (
                                    <circle
                                        key={j}
                                        cx={x(j)}
                                        cy={y(v)}
                                        r={
                                            dates[j] === current
                                                ? 5
                                                : dates.length < 32 ||
                                                    points[j - 1] == null ||
                                                    points[j + 1] == null
                                                  ? 3
                                                  : 0
                                        }
                                    />
                                ),
                            )}
                        </g>
                    );
                })}
            </svg>
            <div className="intelAxis">
                <small>{dates[0]}</small>
                <select
                    aria-label="Inspect observation date"
                    value={current}
                    onChange={(e) => select(e.target.value)}
                >
                    {dates.map((d) => (
                        <option key={d}>{d}</option>
                    ))}
                </select>
                <small>{dates.at(-1)}</small>
            </div>
        </div>
    );
}

function Evidence({ mode, client }: { mode: Mode; client: ClientProject }) {
    const rank = mode === 'rank';
    const [rows, setRows] = useState<Observation[]>([]);
    const [error, fail] = useState('');
    const [filter, setFilter] = useState('');
    const groups = summarize(rows, mode);
    const filtered = rows.filter((r) => !filter || normalize(r.source) === normalize(filter));
    return (
        <>
            <article>
                <details className="intelImport">
                    <summary>
                        {rank ? 'Compare ranking history' : 'Analyze brand mentions'} <span>Paste data</span>
                    </summary>
                    <p>
                        Copy four columns from a spreadsheet for {client.clientName}, without a header. Use
                        one row per observation and up to five {rank ? 'domains' : 'engines'}. This data stays
                        in this view and clears on navigation.
                    </p>
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            const form = e.currentTarget;
                            try {
                                const next = observations(String(new FormData(form).get('rows')), mode);
                                if (summarize(next, mode).length > 5)
                                    throw Error('Compare up to five sources at once.');
                                setRows(next);
                                fail('');
                                setFilter('');
                                form.reset();
                                form.closest('details')?.removeAttribute('open');
                            } catch (err) {
                                fail(err instanceof Error ? err.message : 'Check the pasted data.');
                            }
                        }}
                    >
                        <label>
                            {rank
                                ? 'Date · Domain · Keyword · Rank'
                                : 'Date · Engine · Prompt · Brand mentioned (yes/no)'}
                            <textarea
                                name="rows"
                                required
                                maxLength={500000}
                                placeholder={
                                    rank
                                        ? 'YYYY-MM-DD\texample.com\tkeyword\t8'
                                        : 'YYYY-MM-DD\tEngine\tPrompt\tyes'
                                }
                            />
                        </label>
                        {error && <p role="alert">{error}</p>}
                        <button className="action primary">
                            {rows.length ? 'Replace analysis' : 'Analyze rows'}
                        </button>
                    </form>
                </details>
            </article>
            {groups.length > 0 && (
                <>
                    <div className="duo">
                        <article>
                            <h2>{rank ? 'Top 10 keyword coverage' : 'Brand mention rate'}</h2>
                            <Trend groups={groups} percent />
                            <p className="foot">
                                {rank
                                    ? 'Share of submitted ranks in positions 1–10. Include lower ranks for a meaningful comparison.'
                                    : 'Share of submitted responses mentioning the brand.'}{' '}
                                Each date uses its own sample.
                            </p>
                        </article>
                        <article>
                            <h2>{rank ? 'Coverage by domain' : 'Visibility by engine'}</h2>
                            <div className="overlap">
                                {groups.map((g, i) => {
                                    const last = g.points[g.points.length - 1];
                                    return (
                                        <div key={g.name}>
                                            <div className="flex">
                                                <b>{g.name}</b>
                                                <span className="push">{pct(last.value)}</span>
                                            </div>
                                            <div className="intelBar">
                                                <i
                                                    style={{ width: last.value + '%', background: colors[i] }}
                                                />
                                            </div>
                                            <small>
                                                {last.hits} of {last.total} · {last.date}
                                            </small>
                                        </div>
                                    );
                                })}
                            </div>
                        </article>
                    </div>
                    <article>
                        <h2>
                            {rank ? 'Observed rankings' : 'Sample prompts'}
                            <select
                                className="compact push"
                                aria-label="Filter source"
                                value={filter}
                                onChange={(e) => setFilter(e.target.value)}
                            >
                                <option value="">All sources</option>
                                {groups.map((g) => (
                                    <option key={g.name}>{g.name}</option>
                                ))}
                            </select>
                        </h2>
                        {filtered.slice(0, 50).map((r, i) => (
                            <div key={i} className="record">
                                <span className="grow">
                                    {r.query}
                                    <small>
                                        {r.source} · {r.date}
                                    </small>
                                </span>
                                <b>{rank ? '#' + r.value : r.value ? 'Mentioned' : 'No mention'}</b>
                            </div>
                        ))}
                        <div className="record">
                            <small>
                                Showing {Math.min(50, filtered.length)} of {filtered.length}
                            </small>
                            <button
                                className="action push"
                                onClick={() => {
                                    setRows([]);
                                    setFilter('');
                                    fail('');
                                }}
                            >
                                Clear analysis
                            </button>
                        </div>
                    </article>
                </>
            )}
        </>
    );
}

export function Competitors({ ctx, rivals }: { ctx: Context; rivals: string[] }) {
    const { client, records, visit, tab } = ctx;
    const editable = canEditContent(useCurrentMember().role);
    const [domain, setDomain] = useState(rivals[0] ?? '');
    const [pair, setPair] = useState<[Snapshot, Snapshot]>();
    const [message, notify] = useState('');
    const [busy, setBusy] = useState(false);
    const [onlyGaps, filter] = useState(true);
    const [limit, show] = useState(10);
    const keywords = records.filter((t) => t.targetQuery?.trim());
    const result = pair && compareRanks(...pair);
    const rows = result?.rows.filter((r) => !onlyGaps || !r.shared) ?? [];
    async function compare() {
        const host = domainName(domain);
        if (!host || host === domainName(client.domain ?? '')) {
            notify('Enter a different valid competitor domain.');
            return;
        }
        async function read(other: boolean): Promise<Snapshot> {
            const params = new URLSearchParams({
                clientId: client.id,
                mode: other ? 'competitor' : 'domain',
            });
            if (other) params.set('competitor', host);
            const response = await fetch('/api/campaign/keyword-research?' + params, { cache: 'no-store' });
            const data = await response.json();
            if (!response.ok) throw Error(data.error || 'Could not retrieve rankings.');
            if (
                !Array.isArray(data.keywords) ||
                !data.keywords.every((r: Snapshot['keywords'][number]) => typeof r.keyword === 'string')
            )
                throw Error('Invalid keyword response.');
            return data;
        }
        setBusy(true);
        notify('');
        setPair(undefined);
        try {
            const own = await read(false);
            if (domainName(own.domain) === host) throw Error('Choose a different domain.');
            const other = await read(true);
            setPair([own, other]);
            show(10);
            filter(true);
        } catch (err) {
            notify(err instanceof Error ? err.message : 'Could not compare rankings.');
        } finally {
            setBusy(false);
        }
    }
    return (
        <>
            <div className="duo">
                <article>
                    <h2>Compare organic keywords</h2>
                    <div className="intelBody">
                        {editable ? (
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    if (!busy) void compare();
                                }}
                            >
                                <label>
                                    Competitor domain
                                    <input
                                        value={domain}
                                        disabled={busy}
                                        onChange={(e) => {
                                            setDomain(e.target.value);
                                            notify('');
                                            setPair(undefined);
                                        }}
                                        placeholder="example.com"
                                        required
                                    />
                                </label>
                                <div className="intelControls">
                                    <button className="action primary" disabled={busy}>
                                        {busy ? 'Comparing…' : 'Compare with Ahrefs'}
                                    </button>
                                    <button
                                        type="button"
                                        className="evidence"
                                        onClick={() => tab('integrations')}
                                    >
                                        Integrations <ArrowUpRight />
                                    </button>
                                </div>
                                <small>
                                    Uses up to two Ahrefs requests per comparison. API credits may apply. US
                                    results, up to 100 keywords per site by traffic.
                                </small>
                                {message && <p role="alert">{message}</p>}
                            </form>
                        ) : (
                            <p>Ask a team member with editing access to compare domains.</p>
                        )}
                    </div>
                </article>
                <article>
                    <h2>
                        Saved competitors
                        <button className="push evidence" onClick={() => tab('topical-map')}>
                            Topical map <ArrowUpRight />
                        </button>
                    </h2>
                    {rivals.map((r, i) => (
                        <button
                            disabled={!editable || busy}
                            key={i}
                            className="record"
                            onClick={() => {
                                setDomain(r);
                                setPair(undefined);
                                notify('');
                            }}
                        >
                            {r}
                            <ArrowUpRight className="push" />
                        </button>
                    ))}
                    {!rivals.length && <p className="empty">No competitors saved in the topical map.</p>}
                </article>
            </div>
            {pair && result && (
                <article>
                    <h2>
                        Keyword overlap{' '}
                        <small className="push">
                            {pair[0].domain} · {pair[1].domain}
                        </small>
                    </h2>
                    <div className="overlap">
                        {[result.own, result.other].map((count, i) => (
                            <div key={i}>
                                <div className="flex">
                                    <b>{pair[i].domain}</b>
                                    <small className="push">{count} keywords</small>
                                </div>
                                <div className="intelBar">
                                    <i style={{ width: (count ? (result.shared / count) * 100 : 0) + '%' }} />
                                </div>
                                <small>
                                    {result.shared} shared · {count - result.shared} unique to this sample
                                </small>
                            </div>
                        ))}
                    </div>
                    <h2>
                        Keyword gaps{' '}
                        <button
                            className="push evidence"
                            onClick={() => {
                                filter(!onlyGaps);
                                show(10);
                            }}
                        >
                            {onlyGaps ? 'Show all' : 'Gaps only'}
                        </button>
                    </h2>
                    <p className="foot">
                        A gap means the keyword was absent from the client sample. It may still rank
                        elsewhere.
                    </p>
                    {rows.slice(0, limit).map((r) => {
                        const brief = keywords.find((k) => normalize(k.targetQuery) === normalize(r.keyword));
                        return (
                            <div className="record" key={r.keyword}>
                                <div className="grow">
                                    <strong>{r.keyword}</strong>
                                    <small>
                                        US volume {fmt(r.volume)} · Client{' '}
                                        {r.own
                                            ? '#' + r.own
                                            : r.shared
                                              ? 'rank unavailable'
                                              : 'outside sample'}{' '}
                                        · Rival {r.position ? '#' + r.position : 'rank unavailable'}
                                    </small>
                                </div>
                                {brief ? (
                                    <button className="action" onClick={() => visit(9, brief.id)}>
                                        Brief <ArrowUpRight />
                                    </button>
                                ) : (
                                    <button className="action" onClick={() => tab('topical-map')}>
                                        Topical map
                                    </button>
                                )}
                            </div>
                        );
                    })}
                    {!rows.length && (
                        <p className="empty">
                            {result.other ? 'No gaps in this sample.' : 'No competitor keywords returned.'}
                        </p>
                    )}
                    {limit < rows.length && (
                        <button className="record" onClick={() => show(limit + 10)}>
                            Show more keywords
                        </button>
                    )}
                </article>
            )}
            <Evidence mode="rank" client={client} />
            <article>
                <h2>
                    Target keywords
                    <button className="push evidence" onClick={() => visit(7)}>
                        Research <ArrowUpRight />
                    </button>
                </h2>
                {keywords.slice(0, 8).map((r) => (
                    <button key={r.id} className="record" onClick={() => visit(9, r.id)}>
                        {r.targetQuery}
                        <small className="push">{fmt(r.searchVolumeMonthly)} monthly searches</small>
                    </button>
                ))}
                {!keywords.length && <p className="empty">No target keywords in this topical map.</p>}
            </article>
        </>
    );
}

export function Visibility({ ctx, ai, retry }: { ctx: Context; ai?: AiSearchCardModel; retry: () => void }) {
    const prompts = ctx.records.flatMap((r) =>
        (r.answerBrief?.aiPrompts ?? []).map((prompt) => ({ prompt, record: r })),
    );
    return (
        <>
            {ai?.state === 'ready' ? (
                <>
                    <div className="duo">
                        <article>
                            <h2>Google AI clicks</h2>
                            <Trend
                                groups={[
                                    {
                                        name: 'Monthly clicks',
                                        points: ai.months.map((m) => ({ date: m.month, value: m.clicks })),
                                    },
                                ]}
                            />
                            <p className="foot">
                                Monthly totals across available history. Gaps indicate missing data. The
                                latest month may be incomplete.
                            </p>
                        </article>
                        <article>
                            <h2>Search visibility</h2>
                            {[
                                ['Clicks', fmt(ai.clicks)],
                                ['Impressions', fmt(ai.impressions)],
                                ['CTR', ai.ctr == null ? '—' : (100 * ai.ctr).toFixed(2) + '%'],
                                [
                                    'AI clicks / web clicks',
                                    ai.share == null || ai.shareAboveWeb ? '—' : pct(ai.share * 100),
                                ],
                            ].map(([label, value]) => (
                                <div key={label} className="record">
                                    {label}
                                    <b className="push">{value}</b>
                                </div>
                            ))}
                            <p className="foot">
                                {ai.range.start} – {ai.range.end} · {ai.daysSynced} of {ai.daysExpected} days
                                synced
                                {ai.lowVolume ? ' · Low click volume' : ''}
                                {ai.shareAboveWeb ? ' · Web totals are still catching up.' : ''}
                            </p>
                        </article>
                    </div>
                    <article>
                        <h2>Top landing pages</h2>
                        {ai.pages.map((p) => (
                            <div key={p.page} className="record">
                                <div className="grow">
                                    {p.page}
                                    <small>
                                        {fmt(p.impressions)} impressions ·{' '}
                                        {p.impressions
                                            ? pct((p.clicks / p.impressions) * 100) + ' CTR'
                                            : 'CTR unavailable'}
                                    </small>
                                </div>
                                <b>{fmt(p.clicks)} clicks</b>
                            </div>
                        ))}
                        {!ai.pages.length && <p className="empty">No page-level results for this period.</p>}
                    </article>
                </>
            ) : (
                <article>
                    <h2>Google AI Search</h2>
                    <div className="record">
                        <span className="grow">
                            {ai?.state === 'empty'
                                ? 'No synced AI Search data yet.'
                                : ai?.state === 'disconnected'
                                  ? 'Connect Google Search Console for this client.'
                                  : 'Google AI Search data is unavailable.'}
                        </span>
                        {ai?.state !== 'disconnected' && (
                            <button className="action" onClick={retry}>
                                Retry
                            </button>
                        )}
                        <button className="action" onClick={() => ctx.tab('integrations')}>
                            Integrations
                        </button>
                    </div>
                </article>
            )}
            <Evidence mode="mention" client={ctx.client} />
            <article>
                <h2>
                    Prompts from content briefs{' '}
                    <button className="push evidence" onClick={() => ctx.visit(9)}>
                        All briefs <ArrowUpRight />
                    </button>
                </h2>
                <p className="foot">
                    Use these prompts to check AI answers. Only measured responses count toward brand
                    visibility.
                </p>
                {prompts.slice(0, 12).map(({ prompt, record }, i) => (
                    <button key={i} className="record" onClick={() => ctx.visit(9, record.id)}>
                        <span className="grow">
                            {prompt}
                            <small>{record.title}</small>
                        </span>
                        <ArrowUpRight />
                    </button>
                ))}
                {!prompts.length && <p className="empty">No prompts saved in this client’s briefs.</p>}
            </article>
        </>
    );
}

type Suggestion = {
    draft: WorkDraft;
    label: string;
    reason: string;
    open: () => void;
    icon: ReactNode;
    task?: Task;
    linkedId?: string;
};
export function Recommendations({
    ctx,
    card,
    health,
    days,
    evidence,
}: {
    ctx: Context;
    card?: DashboardModel['cards'][number];
    evidence?: string;
    health?: SiteInventoryPayload['health'];
    days: number;
}) {
    const { client, records, tasks, visit, create } = ctx;
    const router = useRouter();
    const [filter, setFilter] = useState('All');
    const items: Suggestion[] = [];
    const add = (s: Suggestion) => {
        s.task = linkedWork(tasks ?? [], client.id, s.draft.tags[0], s.linkedId);
        items.push(s);
    };
    for (const [key, label] of [
        ['clicks', 'Organic clicks'],
        ['impressions', 'Impressions'],
        ['position', 'Average position'],
    ] as const) {
        const metric = card?.metrics[key];
        if (searchComparisonGap(card) || metric?.change == null || metric.previous == null || metric.value == null)
            continue;
        const loss = metric.change * (key === 'position' ? 1 : -1);
        if (loss <= 0) continue;
        const reason =
            label +
            ' ' +
            fmt(metric.previous) +
            ' → ' +
            fmt(metric.value) +
            ' · Last ' +
            days +
            ' days vs previous ' +
            days +
            ' days';
        const title = 'Investigate the ' + pct(loss * 100) + ' decline in ' + label.toLowerCase();
        add({
            label: 'Review evidence',
            reason,
            icon: <TrendingDown />,
            open: () => router.push(prioritiesHref(client.id, days, key)),
            draft: {
                clientId: client.id,
                category: 'strategy',
                title,
                tags: priorityTags(key, days),
                description:
                    reason +
                    '. Compare the queries and pages driving the change before updating the campaign.',
            },
        });
    }

    if (evidence)
        add({
            label: 'Review Analytics',
            reason: evidence,
            icon: <TrendingDown />,
            open: () => router.push(sourceHref(client.id, 'analytics', days)),
            draft: {
                clientId: client.id,
                category: 'strategy',
                title: 'Investigate the decline in GA4 key events',
                tags: ['ga4-key-events', 'search-window-' + days + 'd'],
                description:
                    evidence +
                    '. Check event coverage and the channel mix in GA4. Compare the Event report with Tag Manager before changing the campaign. These totals do not establish which channel changed.',
            },
        });
    for (const c of health?.categories ?? []) {
        if (!c.deductions.length) continue;
        add({
            label: 'Technical audit',
            reason:
                c.label +
                ' · ' +
                c.deductions.length +
                ' affected URL' +
                (c.deductions.length === 1 ? '' : 's'),
            icon: <Activity />,
            open: () => visit(2, c.key),
            draft: auditDraft(client.id, c),
        });
    }
    for (const r of records.filter(needsBrief)) {
        add({
            label: 'Content brief',
            reason: 'Missing outline · ' + r.targetQuery,
            icon: <FileText />,
            open: () => visit(9, r.id),
            linkedId: r.taskId,
            draft: {
                clientId: client.id,
                category: 'content',
                title: 'Outline ' + (r.title || r.targetQuery),
                tags: ['brief-' + r.id],
                description:
                    'Prepare a heading outline for “' +
                    r.targetQuery +
                    '”. Check the campaign goals and existing pages before drafting.',
            },
        });
    }
    const stage = (s: Suggestion) =>
        s.task?.status === 'done' ? 'Completed' : s.task ? 'Open tasks' : s.linkedId ? 'Linked' : 'Suggested';
    const visible = items.filter((s) => filter === 'All' || stage(s) === filter);
    return (
        <article>
            <div className="intelTabs" role="group" aria-label="Recommendation status">
                {[
                    'All',
                    'Suggested',
                    'Open tasks',
                    'Completed',
                    ...(items.some((s) => stage(s) === 'Linked') ? ['Linked'] : []),
                ].map((label) => (
                    <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>
                        {label}{' '}
                        <span>
                            {label === 'All' ? items.length : items.filter((s) => stage(s) === label).length}
                        </span>
                    </button>
                ))}
            </div>
            {!card && <p className="foot">Comparable search data is unavailable.</p>}
            {card?.changeNote && (
                <p className="foot">Search changes are excluded until the periods are comparable.</p>
            )}
            {!tasks && (
                <p role="status" className="foot">
                    Task links are unavailable. Creation is paused until existing tasks can be checked.
                </p>
            )}
            {visible.map((s) => {
                const id = s.task?.id || s.linkedId;
                return (
                    <div key={s.draft.tags[0]} className="record intelRec">
                        {s.icon}
                        <div className="grow">
                            <strong>{s.draft.title}</strong>
                            <small>{s.reason}</small>
                            <button className="evidence" onClick={s.open}>
                                {s.label} <ArrowUpRight />
                            </button>
                        </div>
                        {id ? (
                            <button
                                className="action"
                                onClick={() => router.push('/tasks?task=' + encodeURIComponent(id))}
                            >
                                <ListChecks />
                                {s.task?.status === 'done' ? 'Completed task' : 'View task'}
                            </button>
                        ) : (
                            create && (
                                <button
                                    className="action primary"
                                    disabled={!tasks}
                                    onClick={() => create(s.draft)}
                                >
                                    <Plus />
                                    Create task
                                </button>
                            )
                        )}
                    </div>
                );
            })}
            {!visible.length && <p className="empty">No matching recommendations from the available data.</p>}
            <p className="foot">
                Based on search declines, Analytics changes, crawl findings and approved or in-progress
                content missing an outline. Completed refers to the task. Recheck the source to verify the
                result.
            </p>
        </article>
    );
}
