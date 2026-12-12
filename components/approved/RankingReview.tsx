'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
    ArrowUpRight,
    Upload,
    Plus,
    ChevronLeft,
    ChevronRight,
    ChartNoAxesCombined,
    Search,
} from 'lucide-react';
import { SemrushPositionTracking } from '@/components/reports/SemrushPositionTracking';
import { getTasksByClient } from '@/lib/supabase/tasks';
import { linkedWork, type WorkDraft } from '@/lib/dashboard/workflow';
import {
    fromPositions,
    matchesRank,
    rankModes,
    positionBands,
    rankDistribution,
    rankTag,
    rankText,
    rankingDraft,
    readRankingCsv,
    type RankMode,
    type Review,
    type CheckedRank,
} from '@/lib/dashboard/rank-review';
import type { Task } from '@/lib/types';

type Props = {
    clientId: string;
    organizationId: string;
    clientName: string;
    site?: string;
    download: (csv: string, name: string) => void;
    revision: number;
    create: (draft: WorkDraft) => void;
};
const pageSize = 10;

function WorkAction({
    row,
    review,
    ctx,
    tasks,
}: {
    row: CheckedRank;
    review: Review;
    ctx: Props;
    tasks?: Task[];
}) {
    const [tag, setTag] = useState<string>();
    const [failed, fail] = useState(false);
    useEffect(() => {
        let current = true;
        rankTag(row)
            .then((value) => {
                if (current) setTag(value);
            })
            .catch(() => {
                if (current) fail(true);
            });
        return () => {
            current = false;
        };
    }, [row]);
    if (failed) return <small>Task link unavailable</small>;
    const task = tag && tasks ? linkedWork(tasks, ctx.clientId, tag) : undefined;
    return task ? (
        <Link className="action" href={'/tasks?task=' + encodeURIComponent(task.id)}>
            {task.status === 'done' ? 'Completed task' : 'View task'} <ArrowUpRight />
        </Link>
    ) : (
        <button
            className="action"
            disabled={!tag || !tasks}
            onClick={() => tag && tasks && ctx.create(rankingDraft(ctx.clientId, review, row, tag))}
        >
            <Plus /> Create task
        </button>
    );
}

function Distribution({ rows, review }: { rows: CheckedRank[]; review: Review }) {
    if (!rows.length) return null;
    const before = rankDistribution(rows, 'before');
    const now = rankDistribution(rows, 'now');
    return (
        <figure className="rankDistribution" aria-label="Position distribution for matching keywords">
            {[before, now].map((values, i) => (
                <div className="rankSeries" key={i}>
                    <span>{i ? review.currentDate : review.priorDate}</span>
                    <div aria-hidden="true">
                        {values.map((value, j) =>
                            value > 0 ? <i key={j} data-band={j} style={{ flex: value }} /> : null,
                        )}
                    </div>
                </div>
            ))}
            <figcaption>
                {positionBands.map((band, i) => (
                    <span key={band}>
                        <i data-band={i} />
                        {band}{' '}
                        <b>
                            {before[i]} → {now[i]}
                        </b>
                    </span>
                ))}
            </figcaption>
        </figure>
    );
}
function Findings({ review, ctx }: { review: Review; ctx: Props }) {
    const [mode, choose] = useState<RankMode>('All');
    const [query, search] = useState('');
    const [page, go] = useState(0);
    const [attempt, retry] = useState(0);
    const [tasks, setTasks] = useState<{ revision: number; rows?: Task[] }>();
    const { clientId, revision } = ctx;
    useEffect(() => {
        let active = true;
        setTasks(undefined);
        getTasksByClient(clientId, true)
            .then((rows) => {
                if (active) setTasks({ revision, rows });
            })
            .catch(() => {
                if (active) setTasks({ revision });
            });
        return () => {
            active = false;
        };
    }, [clientId, revision, attempt]);
    const checked = tasks?.revision === revision ? tasks.rows : undefined;
    const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return review.rows.filter((row) =>
            [row.keyword, row.location, row.campaign, row.device, row.url]
                .join(' ')
                .toLowerCase()
                .includes(needle),
        );
    }, [review, query]);
    const results = filtered.filter((row) => matchesRank(row, mode));
    const max = Math.max(0, Math.ceil(results.length / pageSize) - 1);
    const at = Math.min(max, page);
    const offset = at * pageSize;
    return (
        <article className="rankReview">
            <h2>
                Ranking opportunities{' '}
                <span>
                    {review.source === 'CSV' ? 'Imported CSV' : 'Semrush'} · {review.priorDate} →{' '}
                    {review.currentDate}
                </span>
            </h2>
            <Distribution rows={filtered} review={review} />
            <div className="rankTools">
                <label>
                    <Search />
                    <input
                        type="search"
                        aria-label="Search rankings"
                        placeholder="Search rankings"
                        value={query}
                        onChange={(e) => {
                            search(e.target.value);
                            go(0);
                        }}
                    />
                </label>
                <div className="rankModes" role="group" aria-label="Ranking filter">
                    {rankModes.map((m) => (
                        <button
                            key={m}
                            aria-pressed={mode === m}
                            onClick={() => {
                                choose(m);
                                go(0);
                            }}
                        >
                            {m} <b>{filtered.filter((row) => matchesRank(row, m)).length}</b>
                        </button>
                    ))}
                </div>
            </div>
            <p>
                {mode === 'Lost top 10'
                    ? 'Previously in positions 1–10, now below 10. Missing positions are excluded.'
                    : mode === 'Within reach'
                      ? 'Current positions 11–20, including keywords that dropped from the top 10.'
                      : 'Each row represents one tracked keyword in its campaign and location. A blank rank means no position was recorded.'}
            </p>
            {review.partial && (
                <p role="status">Semrush returned a partial sample. Counts cover loaded rows only.</p>
            )}
            {tasks && tasks.revision === revision && !tasks.rows && (
                <p role="alert">
                    Existing tasks could not be checked.{' '}
                    <button onClick={() => retry((n) => n + 1)}>Retry</button>
                </p>
            )}
            {results.slice(offset, offset + pageSize).map((row, i) => {
                const diff = row.now !== null && row.before !== null ? row.before - row.now : null;
                return (
                    <div key={offset + i} className="rankLine">
                        <div>
                            <strong>{row.keyword}</strong>
                            <small>
                                {[row.campaign, row.location, row.device, row.engine]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </small>
                            {row.url && <small>{row.url}</small>}
                        </div>
                        <div className="rankMove">
                            <span>
                                {rankText(row.before)} → <b>{rankText(row.now)}</b>
                            </span>
                            {diff !== null && (
                                <small data-up={diff > 0 ? 'yes' : diff < 0 ? 'no' : ''}>
                                    {diff === 0
                                        ? 'Unchanged'
                                        : (diff > 0 ? '↑ ' : '↓ ') +
                                          Math.abs(diff) +
                                          ' ' +
                                          (Math.abs(diff) === 1 ? 'place' : 'places')}
                                </small>
                            )}
                        </div>
                        <WorkAction
                            key={JSON.stringify([
                                row.keyword,
                                row.campaign,
                                row.location,
                                row.device,
                                row.engine,
                                row.target,
                                row.language,
                            ])}
                            row={row}
                            ctx={ctx}
                            review={review}
                            tasks={checked}
                        />
                    </div>
                );
            })}
            {!results.length && <p className="empty">No rankings match this view.</p>}
            {results.length > pageSize && (
                <div className="rankPager">
                    <span>
                        {offset + 1}–{Math.min(offset + pageSize, results.length)} of {results.length}
                    </span>
                    <button aria-label="Previous rankings" disabled={at === 0} onClick={() => go(at - 1)}>
                        <ChevronLeft />
                    </button>
                    <button aria-label="Next rankings" disabled={at === max} onClick={() => go(at + 1)}>
                        <ChevronRight />
                    </button>
                </div>
            )}
        </article>
    );
}

export function RankingReview(ctx: Props) {
    const [data, set] = useState<Review | 'live'>();
    const [busy, reading] = useState(false);
    const [error, fail] = useState('');
    const base = '/workspace/' + encodeURIComponent(ctx.clientId);
    return (
        <>
            <div className="approved print:hidden">
                <div className="rankShell">
                    <article className="rankReview">
                        <h2>
                            Keyword rankings{' '}
                            <Link href={base + '?tab=integrations&setup=semrush#semrush-settings'}>
                                Semrush settings <ArrowUpRight />
                            </Link>
                        </h2>
                        <p>
                            {data === 'live'
                                ? 'Semrush Position Tracking · Changing the date range may use additional API units.'
                                : data
                                  ? 'This file stays in this tab until you leave or clear it. Creating a task saves the selected row’s evidence.'
                                  : 'Compare saved positions across locations. Live checks may use Semrush API units. You can also review a Keyword rankings CSV exported from SEO Ops in this browser.'}
                        </p>
                        <div className="rankTools">
                            {data ? (
                                <button className="action" onClick={() => set(undefined)}>
                                    {data === 'live' ? 'Close report' : 'Clear CSV'}
                                </button>
                            ) : (
                                <>
                                    <button
                                        className="action primary"
                                        disabled={busy}
                                        onClick={() => {
                                            fail('');
                                            set('live');
                                        }}
                                    >
                                        <ChartNoAxesCombined />
                                        Load Semrush report
                                    </button>
                                    <label className="action rankFile">
                                        <Upload />
                                        {busy ? 'Reading…' : 'Review CSV'}
                                        <input
                                            type="file"
                                            accept=".csv,text/csv"
                                            aria-label="Review CSV"
                                            disabled={busy}
                                            onChange={async (e) => {
                                                const file = e.target.files?.[0];
                                                e.target.value = '';
                                                if (!file) return;
                                                reading(true);
                                                fail('');
                                                try {
                                                    if (file.size > 5 * 1024 * 1024)
                                                        throw Error('Choose a CSV under 5 MB.');
                                                    set(readRankingCsv(await file.text(), ctx.clientName));
                                                } catch (err) {
                                                    fail(
                                                        err instanceof Error
                                                            ? err.message
                                                            : 'Could not read this file.',
                                                    );
                                                } finally {
                                                    reading(false);
                                                }
                                            }}
                                        />
                                    </label>
                                </>
                            )}
                            <Link href={base + '?tab=overview&studio=strategy'}>
                                Strategy <ArrowUpRight />
                            </Link>
                            <Link href={base + '?tab=overview&studio=briefs'}>
                                Content briefs <ArrowUpRight />
                            </Link>
                        </div>
                        {error && <p role="alert">{error}</p>}
                    </article>
                    {data && data !== 'live' && <Findings review={data} ctx={ctx} />}
                </div>
            </div>
            {data === 'live' && (
                <SemrushPositionTracking
                    organizationId={ctx.organizationId}
                    clientId={ctx.clientId}
                    clientName={ctx.clientName}
                    site={ctx.site}
                    viewer={false}
                    download={ctx.download}
                    review={(visible) => (
                        <div className="approved print:hidden">
                            <div className="rankShell">
                                <Findings
                                    key={JSON.stringify([
                                        visible.currentDate,
                                        visible.priorDate,
                                        visible.locations.map((l) => l.campaign.id),
                                    ])}
                                    review={fromPositions(visible)}
                                    ctx={ctx}
                                />
                            </div>
                        </div>
                    )}
                />
            )}
        </>
    );
}
