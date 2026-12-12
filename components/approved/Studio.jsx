'use client';
import { KeywordCharts } from './KeywordCharts';
import { asContentBoardRecord, boardLink } from '@/lib/content/board';
import { canEditContent } from '@/lib/content/access';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import React, { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
    CalendarDays,
    Columns3,
    List,
    FileText,
    Plus,
    Folder,
    ArrowUpRight,
    Target,
    Network,
    Layers,
    SquareCheckBig,
    ChevronRight,
    ChevronLeft,
    Search,
} from 'lucide-react';
import { displayedProductionStatus } from '@/lib/topical-map/production';
import { updateContentRecord } from '@/lib/content/client';
const stages = ['Planned', 'Writing', 'Review', 'Published'];
const contentTabs = ['Content planner', 'Keyword research', 'Topical map', 'Content briefs'];
const when = (d) =>
    d ? new Date(d + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No date';
const fmt = (n) => (n == null ? '—' : n.toLocaleString('en-US'));
const monthKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
export function Studio({ map, silos, records, view, visit, record, tab, tasks }) {
    const [rows, setRows] = useState(records);
    const [message, notify] = useState('');
    const saving = useRef(false);
    const editable = canEditContent(useCurrentMember().role);
    const groups = silos.map((g) => g.name);
    const items = rows.map((r) => {
        const status = displayedProductionStatus(r);
        const stage = ['published', 'already_live'].includes(status)
            ? 3
            : ['client_review', 'ready', 'awaiting_approval'].includes(status)
              ? 2
              : status === 'writing'
                ? 1
                : 0;
        return {
            ...r,
            source: r.id,
            due: r.dueDate || r.scheduledFor,
            production: status.replaceAll('_', ' '),
            brief: {
                id: r.id,
                headline: r.title,
                q: r.targetQuery,
                stage,
                cluster: silos.findIndex((g) => g.id === r.siloId),
            },
        };
    });
    const patch = async (t, { due }) => {
        if (!editable || saving.current || !map) return;
        saving.current = true;
        notify('Saving deadline…');
        try {
            const result = await updateContentRecord({
                clientId: map.clientId,
                recordId: t.id,
                dueDate: due,
            });
            if (!result.record) notify(result.error || 'Could not save deadline.');
            else {
                setRows((old) => old.map((r) => (r.id === t.id ? result.record : r)));
                notify('Deadline saved.');
            }
        } catch {
            notify('Could not save deadline.');
        } finally {
            saving.current = false;
        }
    };
    const ctx = {
        editable,
        clientId: map?.clientId,
        tasks,
        items,
        source: record,
        visit,
        patch,
        tab,
        groups,
        silos,
        rows: items.map((t) => ({ ...t, cluster: t.brief.cluster, q: t.targetQuery })),
        m: { campaign: map?.title || 'Topical map' },
        start: () => tab('topical-map'),
    };
    return (
        <>
            {message && <p role="status">{message}</p>}
            <Content ctx={ctx} view={view} />
        </>
    );
}
function ContentCard({ t, ctx }) {
    return (
        <button className="articleCard" onClick={() => ctx.visit(9, t.id)}>
            <small>
                <Folder />
                {ctx.groups[t.brief.cluster] || t.pageType}
            </small>
            <strong>{t.title}</strong>
            <span className="articleKw">{t.targetQuery}</span>
            <div>
                <span>
                    <CalendarDays />
                    {when(t.due)}
                </span>
                <small className="push">{t.production}</small>
            </div>
        </button>
    );
}
function Status({ stage }) {
    return (
        <span className={'articleStatus s' + stage}>
            <i />
            {stages[stage]}
        </span>
    );
}
function CalendarView({ ctx }) {
    const { items, visit, patch } = ctx;
    const [over, H] = useState(null);
    const [date, move] = useState(() => new Date());
    const month = new Date(date.getFullYear(), date.getMonth(), 1);
    const offset = (month.getDay() + 6) % 7;
    const count = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    const step = (n) => move(new Date(month.getFullYear(), month.getMonth() + n, 1));
    return (
        <article className="calendarView">
            <h2>
                <button aria-label="Previous month" onClick={() => step(-1)}>
                    <ChevronLeft />
                </button>
                {month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                <button aria-label="Next month" onClick={() => step(1)}>
                    <ChevronRight />
                </button>{' '}
                <small className="push">Draft deadlines</small>
            </h2>
            <div className="monthGrid">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((s) => (
                    <b key={s}>{s}</b>
                ))}
                {Array.from({ length: Math.ceil((count + offset) / 7) * 7 }, (_, i) => {
                    const n = i + 1 - offset;
                    if (n < 1 || n > count) return <div key={i} className="outside" />;
                    const date = monthKey(month) + '-' + String(n).padStart(2, '0');
                    const due = items.filter((t) => t.due === date);
                    return (
                        <div
                            key={i}
                            data-day={n}
                            className={(over === n ? 'dayOver ' : '') + (due.length ? 'hasDraft' : '')}
                            onDragOver={(e) => {
                                e.preventDefault();
                                H(n);
                            }}
                            onDragLeave={() => H(null)}
                            onDrop={(e) => {
                                e.preventDefault();
                                H(null);
                                const t = items.find(
                                    (x) => x.source === e.dataTransfer.getData('text/plain'),
                                );
                                if (t) patch(t, { due: date });
                            }}
                        >
                            <small>{n}</small>
                            {due.map((t) => (
                                <button
                                    draggable={ctx.editable}
                                    key={t.id}
                                    onDragStart={(e) => e.dataTransfer.setData('text/plain', t.source)}
                                    onClick={() => visit(9, t.source)}
                                >
                                    <span className={'articleStatus s' + t.brief.stage}>
                                        <i />
                                    </span>
                                    {t.brief.headline || t.brief.q}
                                </button>
                            ))}
                        </div>
                    );
                })}
            </div>
        </article>
    );
}

function Library({ ctx, board }) {
    const { items, visit } = ctx;
    const [search, query] = useState('');
    const list = items
        .filter((t) => !board || t.production !== 'declined')
        .filter((t) => (t.brief.headline + ' ' + t.brief.q).toLowerCase().includes(search.toLowerCase()));
    if (!board)
        return (
            <article className="briefList">
                <div className="filters">
                    <div className="query">
                        <Search />
                        <input
                            aria-label="Search briefs"
                            type="search"
                            placeholder="Find a title or keyword"
                            value={search}
                            onChange={(e) => query(e.target.value)}
                        />
                    </div>
                    <small>{list.length} briefs</small>
                </div>
                {list.map((t) => (
                    <button key={t.id} className="record" onClick={() => visit(9, t.source)}>
                        <FileText />
                        <div className="grow">
                            <strong>{t.brief.headline || t.brief.q}</strong>
                            <small>
                                {t.brief.q} · {t.production}
                            </small>
                        </div>
                        <Status stage={t.brief.stage} />
                        <small>{when(t.due)}</small>
                        <ChevronRight />
                    </button>
                ))}
                {!list.length && <p className="empty">No matching briefs.</p>}
            </article>
        );
    return (
        <div className="kanban">
            {stages.map((s, i) => {
                const group = list.filter((t) => t.brief.stage === i);
                return (
                    <div key={s} className="lane">
                        <h3>
                            <Status stage={i} />
                            <small className="push">{group.length}</small>
                        </h3>
                        {group.map((t) => (
                            <ContentCard key={t.id} t={t} ctx={ctx} />
                        ))}
                        {!group.length && <small className="empty">No articles</small>}
                    </div>
                );
            })}
        </div>
    );
}
function TopicMap({ ctx }) {
    const { m, rows, items, visit, start, source } = ctx;
    const selected = rows.find((r) => r.id === source);
    const [active, A] = useState(selected?.cluster ?? 0);
    const canvas = React.useRef(null);
    const [paths, draw] = useState([]);
    React.useLayoutEffect(() => {
        const root = canvas.current;
        const anchor = root.querySelector('[aria-pressed="true"]');
        const leaves = Array.from(root.querySelectorAll('.leaf'));
        function redraw() {
            const outer = root.getBoundingClientRect(),
                branch = anchor.getBoundingClientRect();
            const x = branch.right - outer.left,
                y = branch.top + branch.height / 2 - outer.top;
            draw(
                leaves.map((leaf) => {
                    const r = leaf.getBoundingClientRect(),
                        endX = r.left - outer.left,
                        endY = r.top + r.height / 2 - outer.top;
                    const mid = (x + endX) / 2;
                    return (
                        'M' +
                        x +
                        ' ' +
                        y +
                        ' C' +
                        mid +
                        ' ' +
                        y +
                        ' ' +
                        mid +
                        ' ' +
                        endY +
                        ' ' +
                        endX +
                        ' ' +
                        endY
                    );
                }),
            );
        }
        const observer = new ResizeObserver(redraw);
        [root, anchor, ...leaves].forEach((el) => observer.observe(el));
        redraw();
        return () => observer.disconnect();
    }, [active, rows.length]);
    const groups = ctx.groups;
    return (
        <article className="mapBoard">
            <div className="mapHead">
                <span>
                    <i />
                    {items.length} briefs
                </span>
                <span>
                    <i />
                    {groups.length} topic groups
                </span>
                <small className="push">Select a cluster to see its topics</small>
            </div>
            <div className="mapCanvas" ref={canvas}>
                <svg aria-hidden="true" className="treeEdges">
                    {paths.map((d, i) => (
                        <path key={i} className={'line' + active} d={d} />
                    ))}
                </svg>
                <button className="pillar" onClick={() => visit(1)}>
                    <Layers />
                    <span>
                        {m.campaign}
                        <small>Campaign pillar ↗</small>
                    </span>
                </button>
                <svg viewBox="0 0 100 300" className="fork" preserveAspectRatio="none">
                    {groups.map((g, i) => (
                        <path
                            key={i}
                            className={'line' + (i % 3)}
                            d={
                                'M0 150 C55 150 45 ' +
                                ((i + 0.5) * 300) / groups.length +
                                ' 100 ' +
                                ((i + 0.5) * 300) / groups.length
                            }
                            vectorEffect="non-scaling-stroke"
                        />
                    ))}
                </svg>
                <div className="branches">
                    {groups.map((label, i) => (
                        <button
                            key={i}
                            className={'topic color' + (i % 3)}
                            aria-pressed={i === active}
                            onClick={() => A(i)}
                        >
                            <Network />
                            <span>
                                {label}
                                <small>
                                    {items.filter((t) => t.brief.cluster === i).length} briefs ·{' '}
                                    {rows.filter((r) => r.cluster === i).length} topics
                                </small>
                            </span>
                        </button>
                    ))}
                </div>
                <div className={'leaves color' + (active % 3)}>
                    {rows
                        .filter((r) => r.cluster === active)
                        .map((r) => {
                            const item = items.find((t) => t.brief.id === r.id);
                            return (
                                <button
                                    key={r.id}
                                    className={'leaf ' + (r.id === source ? 'selectedLeaf' : '')}
                                    onClick={() => (item ? visit(9, item.source) : start(r))}
                                >
                                    <span className={'articleStatus s' + (item?.brief.stage ?? 4)}>
                                        <i />
                                    </span>
                                    <span>
                                        {item?.brief.headline || r.q}
                                        <small>
                                            {item
                                                ? stages[item.brief.stage] + ' · ' + when(item.due)
                                                : 'Create brief · ' +
                                                  (r.volume ? fmt(r.volume) + ' searches' : 'Custom topic')}
                                        </small>
                                    </span>
                                    {item ? <ArrowUpRight className="push" /> : <Plus className="push" />}
                                </button>
                            );
                        })}
                </div>
            </div>
            <div className="mapFoot">
                <b>{groups[active]}</b>
                <button onClick={() => visit(7, ctx.silos[active].id)}>
                    Research cluster <ArrowUpRight />
                </button>
                <button onClick={() => start(null, active)}>
                    <Plus />
                    New topic
                </button>
            </div>
        </article>
    );
}

function KeywordTable({ ctx }) {
    const [needle, set] = useState(''),
        [cluster, choose] = useState(ctx.silos.some((g) => g.id === ctx.source) ? ctx.source : ''),
        [sort, order] = useState('searchVolumeMonthly');
    const [intent, setIntent] = useState('');
    const candidates = ctx.items
        .filter(
            (t) =>
                (!cluster || t.siloId === cluster) &&
                (t.targetQuery + ' ' + t.title).toLowerCase().includes(needle.trim().toLowerCase()),
        )
        .map((t) => {
            const kind = ctx.silos[t.brief.cluster]?.searchIntent;
            return {
                ...t,
                q: t.targetQuery || t.title,
                volume: t.searchVolumeMonthly,
                kd: t.keywordDifficulty,
                intent: kind ? kind[0].toUpperCase() + kind.slice(1).toLowerCase() : 'Unclassified',
            };
        });
    const rows = candidates
        .filter((t) => !intent || t.intent === intent)
        .sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
    return (
        <article className="keywordTable">
            <div className="filters">
                <div className="query">
                    <Search />
                    <input
                        type="search"
                        aria-label="Search keywords"
                        placeholder="Find a keyword"
                        value={needle}
                        onChange={(e) => {
                            set(e.target.value);
                            setIntent('');
                        }}
                    />
                </div>
                <select
                    aria-label="Topic group"
                    value={cluster}
                    onChange={(e) => {
                        choose(e.target.value);
                        setIntent('');
                    }}
                >
                    <option value="">All topics</option>
                    {ctx.silos.map((g) => (
                        <option value={g.id} key={g.id}>
                            {g.name}
                        </option>
                    ))}
                </select>
                <select aria-label="Sort keywords" value={sort} onChange={(e) => order(e.target.value)}>
                    <option value="searchVolumeMonthly">Highest volume</option>
                    <option value="keywordDifficulty">Highest difficulty</option>
                </select>
                <button className="action" onClick={() => ctx.tab('keyword-rankings')}>
                    Rankings <ArrowUpRight />
                </button>
            </div>
            <KeywordCharts
                rows={candidates}
                intent={intent}
                onIntent={setIntent}
                open={(t) => ctx.visit(9, t.id)}
            />
            <div className="kwRow khead">
                <span>Keyword</span>
                <span>Intent</span>
                <span>Volume</span>
                <span>Difficulty</span>
                <span>Content</span>
            </div>
            {rows.map((t) => (
                <div key={t.id} className="kwRow">
                    <button className="toMap" onClick={() => ctx.visit(8, t.id)}>
                        {t.targetQuery || t.title}
                        <small>{ctx.groups[t.brief.cluster]}</small>
                    </button>
                    <span>{t.intent}</span>
                    <b>{fmt(t.searchVolumeMonthly)}</b>
                    <b>{fmt(t.keywordDifficulty)}</b>
                    <button className="action connect" onClick={() => ctx.visit(9, t.id)}>
                        Brief <ChevronRight />
                    </button>
                </div>
            ))}
            {!rows.length && <p className="empty">No matching keywords.</p>}
        </article>
    );
}
function Editor({ item: t, ctx }) {
    const link = boardLink(asContentBoardRecord(t), ctx.clientId);
    const linkedTask =
        t.taskId ||
        ctx.tasks?.find((task) => task.clientId === ctx.clientId && task.tags?.includes('brief-' + t.id))?.id;
    const delivery = ctx.tasks?.find(
        (task) => task.id === linkedTask && task.clientId === ctx.clientId,
    )?.deliverableId;
    const router = useRouter();
    return (
        <>
            <div className="studioHead">
                <button className="action" onClick={() => ctx.visit(9)}>
                    <ChevronLeft /> All briefs
                </button>
                <button className="action primary push" onClick={() => ctx.tab('content')}>
                    Manage content <ArrowUpRight />
                </button>
            </div>
            <div className="workspace">
                <div className="duo briefDetail">
                    <article>
                        <h2>{t.title}</h2>
                        <p>
                            {t.targetQuery} · {t.wordCountMin}–{t.wordCountMax} words
                        </p>
                        {t.uniqueAngle && <p>{t.uniqueAngle}</p>}
                        <h3>Opening answer</h3>
                        <p>{t.answerFirst60 || 'No opening answer saved.'}</p>
                        <h3>Outline</h3>
                        {t.answerBrief?.headings?.map((h, i) => (
                            <div className="record" key={i}>
                                {h}
                            </div>
                        ))}
                        {!t.answerBrief?.headings?.length && <p>No outline saved.</p>}
                    </article>
                    <article>
                        <h2>Production</h2>
                        <div className="record">
                            Status <b className="push">{t.production}</b>
                        </div>
                        {link.kind === 'approvals' && ctx.clientId && (
                            <button className="record" onClick={() => router.push(link.href)}>
                                {link.label} <ArrowUpRight className="push" />
                            </button>
                        )}
                        {link.kind === 'waiting' && <p role="status">{link.label}</p>}
                        {(link.kind === 'draft' || link.kind === 'live') && (
                            <a className="record" href={link.href} target="_blank" rel="noopener noreferrer">
                                {link.label} <ArrowUpRight className="push" />
                            </a>
                        )}
                        <label className="record">
                            Deadline{' '}
                            <input
                                className="push"
                                type="date"
                                disabled={!ctx.editable}
                                value={t.due || ''}
                                onChange={(e) => {
                                    if (e.target.value) ctx.patch(t, { due: e.target.value });
                                }}
                            />
                        </label>
                        <button className="record" onClick={() => ctx.visit(8, t.id)}>
                            Topical map <ArrowUpRight className="push" />
                        </button>
                        <button className="record" onClick={() => ctx.visit(1)}>
                            Campaign strategy <ArrowUpRight className="push" />
                        </button>
                        <button
                            className="record"
                            onClick={() =>
                                delivery
                                    ? router.push('/deliverables?deliverable=' + encodeURIComponent(delivery))
                                    : ctx.visit(11)
                            }
                        >
                            {delivery ? 'Linked deliverable' : 'Deliverables'}{' '}
                            <ArrowUpRight className="push" />
                        </button>
                        <button
                            className="record"
                            onClick={() =>
                                linkedTask
                                    ? router.push('/tasks?task=' + encodeURIComponent(linkedTask))
                                    : ctx.visit(10)
                            }
                        >
                            {linkedTask ? 'Linked task' : 'Client tasks'} <ArrowUpRight className="push" />
                        </button>
                    </article>
                </div>
            </div>
        </>
    );
}
export function Content({ ctx, view }) {
    const { source, visit, items, m, start } = ctx;
    const [board, B] = useState('Board');
    const item = view === 9 && items.find((t) => t.source === source);
    return (
        <div className="contentStudio">
            <div className="studioTabs">
                {['Planner', 'Keywords', 'Topical map', 'Briefs'].map((label, i) => {
                    const Icon = [CalendarDays, Search, Network, FileText][i];
                    return (
                        <button
                            key={i}
                            aria-current={view === 6 + i ? 'page' : undefined}
                            onClick={() => visit(6 + i)}
                        >
                            <Icon />
                            {label}
                        </button>
                    );
                })}
            </div>
            {item ? (
                <Editor key={item.source} item={item} ctx={ctx} />
            ) : (
                <>
                    <div className="studioHead">
                        <h2>{contentTabs[view - 6]}</h2>
                        {view === 6 && (
                            <div className="switchMode">
                                <button aria-pressed={board === 'Board'} onClick={() => B('Board')}>
                                    <Columns3 />
                                    Board
                                </button>
                                <button aria-pressed={board === 'Calendar'} onClick={() => B('Calendar')}>
                                    <CalendarDays />
                                    Calendar
                                </button>
                                <button aria-pressed={board === 'List'} onClick={() => B('List')}>
                                    <List />
                                    List
                                </button>
                            </div>
                        )}
                        <button className="action primary" onClick={() => start()}>
                            <Plus />
                            Manage topics
                        </button>
                    </div>
                    <div className="studioMeta">
                        <button onClick={() => visit(1)}>
                            <Target />
                            Campaign strategy
                            <ArrowUpRight />
                        </button>
                        <button onClick={() => visit(11)}>
                            <Folder />
                            Deliverables
                            <ArrowUpRight />
                        </button>
                        <button onClick={() => visit(10)}>
                            <SquareCheckBig />
                            Client tasks
                            <ArrowUpRight />
                        </button>
                        <small className="push">
                            {view === 7
                                ? 'Monthly estimates'
                                : view === 6
                                  ? items.length +
                                    ' briefs · ' +
                                    items.filter((t) => t.brief.stage === 3).length +
                                    ' published'
                                  : m.campaign}
                        </small>
                    </div>
                    {view === 6 &&
                        (board === 'Calendar' ? (
                            <CalendarView ctx={ctx} />
                        ) : (
                            <Library ctx={ctx} board={board === 'Board'} />
                        ))}
                    {view === 7 && <KeywordTable key={source} ctx={ctx} />}
                    {view === 8 &&
                        (ctx.groups.length ? (
                            <TopicMap ctx={ctx} />
                        ) : (
                            <article>
                                <p className="empty">No topics yet.</p>
                            </article>
                        ))}
                    {view === 9 && <Library ctx={ctx} board={false} />}
                </>
            )}
        </div>
    );
}
