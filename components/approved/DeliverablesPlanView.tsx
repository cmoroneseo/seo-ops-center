'use client';

import { useEffect, useState } from 'react';
import { CircleAlert, ExternalLink } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useOrganization } from '@/components/providers/organization-provider';
import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import {
    buildDeliverablesPeriodSummary, deliverablesPlanMonthBounds, formatPeriodLabel, monthPeriodKey, pieceIsOverdue, type DeliverablePlanPiece,
} from '@/lib/deliverables-plan/tracking';
import { reopenDeliverablePiece, updateDeliverablePlanPiece } from '@/lib/deliverables-plan/tracking-db';
import {
    clampDeliverablesPlanMonth, loadDeliverablesPlanPeriod, type LoadDeliverablesPlanPeriod,
    type PlanClient, type PlanOwner, type PlanTaskOption,
} from '@/lib/deliverables-plan/tracking-workspace';
import { deliverableCadenceLabels, lineToCommitment, type DeliverablePlanLine } from '@/lib/deliverables-plan/types';
import { isDateString, pacificToday } from '@/lib/deliverables-timeline/months';
import { parseHttpUrl } from '@/lib/search-reporting/proof';
import { DeliverablesPlanShippingForm } from './DeliverablesPlanShippingForm';

const cadenceSuffix = { monthly: '/ month', quarterly: '/ quarter', one_time: 'one-time' };

type Props = {
    client: PlanClient;
    initialMonth?: string;
    readOnly?: boolean;
    summary?: boolean;
    loadPeriod?: LoadDeliverablesPlanPeriod;
};

export function DeliverablesPlanView(props: Props) {
    if (!deliverablesPlanEnabled() || props.client.setupScope?.mode !== 'deliverables') return null;
    return <PlanWorkspace key={props.client.id} {...props} />;
}

function PlanWorkspace({ client, initialMonth, readOnly, summary, loadPeriod = loadDeliverablesPlanPeriod }: Props) {
    const { organization, memberships } = useOrganization();
    const role = memberships.find(m => m.organizationId === client.organizationId)?.role;
    const review = !!summary || !!readOnly || !role || role === 'viewer';
    const [month, setMonth] = useState(() => initialMonth ?? monthPeriodKey(pacificToday()));
    const [retry, setRetry] = useState(0);
    const active = client.status === 'Active';
    if (organization?.id !== client.organizationId) return null;

    return (
        <article className={summary ? 'planTracker planSummaryCard' : 'planTracker'}>
            <h2>
                {summary ? `${client.clientName} · ` : ''}
                {active ? 'Promised vs shipped' : 'Promised deliverables'}
                {active && review && !summary && <span className="muted push">{formatPeriodLabel(month)}</span>}
            </h2>
            {active ? (
                <Period key={JSON.stringify([month, review, retry, client.setupScope?.deliverables])}
                    client={client} date={month + '-01'} setMonth={setMonth} readOnly={review} summary={!!summary}
                    loadPeriod={loadPeriod} retry={() => setRetry(value => value + 1)} />
            ) : (
                <ScopeFallback lines={client.setupScope?.deliverables ?? []}
                    note="Trackable items generate automatically when this client becomes active." />
            )}
        </article>
    );
}

function ScopeFallback({ lines, note }: { lines: DeliverablePlanLine[]; note?: string }) {
    return (
        <div className="planBody">
            {note && <p className="muted">{note}</p>}
            <dl className="planScope">
                {lines.map(line => (
                    <div key={line.id}>
                        <dt>{lineToCommitment(line).title}</dt>
                        <dd>{Number.isFinite(line.quantity) ? line.quantity : '—'} {cadenceSuffix[line.cadence]}</dd>
                    </div>
                ))}
            </dl>
        </div>
    );
}

type PeriodData = Awaited<ReturnType<LoadDeliverablesPlanPeriod>>;

function Period({ client, date, setMonth, readOnly, summary, loadPeriod, retry }: {
    client: PlanClient; date: string; setMonth: (month: string) => void; readOnly: boolean; summary: boolean;
    loadPeriod: LoadDeliverablesPlanPeriod; retry: () => void;
}) {
    const [data, setData] = useState<PeriodData | null>(null);
    const [failed, setFailed] = useState(false);
    const { id, organizationId, launchDate, onboardingDate } = client;
    useEffect(() => {
        let cancelled = false;
        loadPeriod({ id, organizationId, launchDate, onboardingDate }, date, readOnly, { pastOpen: readOnly && !summary }).then(
            result => { if (!cancelled) setData(result); },
            () => { if (!cancelled) setFailed(true); },
        );
        return () => { cancelled = true; };
    }, [id, organizationId, launchDate, onboardingDate, date, readOnly, summary, loadPeriod]);

    const lines = client.setupScope?.deliverables ?? [];
    if (!data) return (
        <div className="planBody">
            {!failed ? <p role="status" className="muted">Loading progress…</p> :
                !readOnly && <div role="alert" className="planError"><CircleAlert aria-hidden="true" />Tracking is unavailable. <button type="button" className="planBtn dark" onClick={retry}>Try again</button></div>}
            <ScopeFallback lines={lines} />
        </div>
    );

    const today = pacificToday();
    const { minMonth, maxMonth } = deliverablesPlanMonthBounds(client, data.commitments, today);
    const summaryData = buildDeliverablesPeriodSummary(lines, data.commitments, data.pieces, data.date, { client, today });
    function replacePiece(updated: DeliverablePlanPiece) {
        setData(current => current && ({
            ...current,
            pieces: current.pieces.map(piece => piece.id === updated.id ? updated : piece),
            pastOpenPieces: current.pastOpenPieces.map(piece => piece.id === updated.id ? updated : piece)
                .filter(piece => piece.stage !== 'published'),
        }));
    }

    const rowProps = { db: data.db, owners: data.owners, tasks: data.tasks, onChange: replacePiece };
    const progress = summaryData.promised ? 100 * (1 - summaryData.remaining / summaryData.promised) : 0;
    return (
        <>
            <div className="planSummary">
                <strong aria-live="polite">{summaryData.shipped} of {summaryData.promised} shipped this period</strong>
                <span className="bar" aria-hidden><b style={{ width: `${progress}%` }} /></span>
                {!readOnly && <label className="planMonth">
                    Month
                    <input type="month" aria-label={`Tracking month for ${client.clientName}`}
                        min={minMonth} max={maxMonth} value={monthPeriodKey(data.date)}
                        onChange={event => {
                            const next = event.target.value;
                            if (isDateString(next + '-01')) setMonth(clampDeliverablesPlanMonth(next, minMonth, maxMonth));
                        }} />
                </label>}
            </div>
            {summaryData.lines.map(line => (
                <section key={line.periodKey + ':' + line.lineId} className="planLine">
                    <div className="planLineHead">
                        <h3>
                            {line.title} · {deliverableCadenceLabels[line.cadence]}
                            {line.cadence !== 'one_time' && <span className="muted"> · {formatPeriodLabel(line.periodKey)}</span>}
                        </h3>
                        <span>{line.shipped} / {line.promised} shipped</span>
                    </div>
                    {!readOnly && line.pieces.map(piece => <PieceRow key={piece.id} piece={piece} {...rowProps} />)}
                    {readOnly && !summary && line.pieces.map(piece => <ReadOnlyRow key={piece.id} piece={piece} owners={data.owners} />)}
                </section>
            ))}
            {!summary && data.pastOpenPieces.length > 0 && (
                <section aria-label="Still open from earlier periods" className="planLine">
                    <div className="planLineHead"><h3>Still open from earlier periods</h3></div>
                    {readOnly
                        ? data.pastOpenPieces.map(piece => <ReadOnlyRow key={piece.id} piece={piece} owners={data.owners} />)
                        : data.pastOpenPieces.map(piece => <PieceRow key={piece.id} piece={piece} earlier {...rowProps} />)}
                </section>
            )}
        </>
    );
}

function statusLabel(piece: DeliverablePlanPiece) {
    if (pieceIsOverdue(piece)) return 'Overdue';
    return piece.stage === 'published' ? 'Shipped' : piece.stage === 'brief' ? 'Not started' : 'In progress';
}

function statusClass(piece: DeliverablePlanPiece) {
    if (pieceIsOverdue(piece)) return 'overdue';
    return piece.stage === 'published' ? 'shipped' : piece.stage === 'brief' ? 'idle' : 'open';
}

function ReadOnlyRow({ piece, owners }: { piece: DeliverablePlanPiece; owners: PlanOwner[] }) {
    const shipped = piece.stage === 'published';
    const proof = shipped && parseHttpUrl(piece.proofUrl);
    const owner = owners.find(item => item.id === piece.assigneeId)?.name;
    return (
        <div className="planRow">
            <div className="planRowMain">
                <strong>{piece.title}</strong>
                <span className={'planStatus ' + statusClass(piece)}>{statusLabel(piece)}</span>
            </div>
            <div className="planMeta">
                {owner && <span>{owner}</span>}
                {piece.dueOn && <span>Due {piece.dueOn.slice(0, 10)}</span>}
                {shipped && piece.shippedAt && <time dateTime={piece.shippedAt}>Shipped {pacificToday(new Date(piece.shippedAt))}</time>}
                {proof && <a href={proof.href} target="_blank" rel="noopener noreferrer">View proof <ExternalLink aria-hidden="true" /></a>}
                {piece.proofNote && <span>{piece.proofNote}</span>}
            </div>
        </div>
    );
}

function PieceRow({ db, piece, owners, tasks, earlier, onChange }: {
    tasks: PlanTaskOption[] | null; earlier?: boolean;
    db: SupabaseClient; piece: DeliverablePlanPiece; owners: PlanOwner[]; onChange: (piece: DeliverablePlanPiece) => void;
}) {
    const [confirming, setConfirming] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [draftTitle, setDraftTitle] = useState<string | null>(null);
    const dueOn = piece.dueOn?.slice(0, 10) ?? '';
    const shipped = piece.stage === 'published';
    const proof = shipped && parseHttpUrl(piece.proofUrl);

    async function save(change: () => Promise<DeliverablePlanPiece>) {
        setSaving(true);
        setError('');
        try {
            onChange(await change());
            setDraftTitle(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save this change. Please try again.');
        } finally {
            setSaving(false);
        }
    }

    function rename() {
        const title = draftTitle?.trim();
        if (!title || saving) return;
        if (title === piece.title) return setDraftTitle(null);
        void save(() => updateDeliverablePlanPiece(db, piece.id, { title }));
    }

    return (
        <div className="planRow">
            <div className="planRowMain">
                {draftTitle === null ? <>
                    <strong>{piece.title}</strong>
                    <button type="button" className="planRename" disabled={saving || confirming}
                        onClick={() => { setError(''); setDraftTitle(piece.title); }}>Rename</button>
                </> : <>
                    <input type="text" autoFocus aria-label={`Title for ${piece.title}`}
                        disabled={saving} value={draftTitle} onChange={e => setDraftTitle(e.target.value)}
                        onKeyDown={e => {
                            if (e.nativeEvent.isComposing) return;
                            if (e.key === 'Enter') { e.preventDefault(); rename(); }
                            if (e.key === 'Escape') { e.preventDefault(); setDraftTitle(null); setError(''); }
                        }} />
                    <button type="button" className="planBtn" disabled={saving || !draftTitle.trim()} onClick={rename}>Save</button>
                    <button type="button" className="planBtn" disabled={saving}
                        onClick={() => { setDraftTitle(null); setError(''); }}>Cancel</button>
                </>}
                {earlier && <span className="planPeriod">{formatPeriodLabel(piece.periodKey)}</span>}
                <span className={'planStatus ' + statusClass(piece)}>{statusLabel(piece)}</span>
            </div>
            <fieldset disabled={saving || confirming || draftTitle !== null} className="planFields">
                <label>
                    Owner
                    <select aria-label={`Owner for ${piece.title}`} value={piece.assigneeId ?? ''}
                        onChange={e => {
                            const assigneeId = e.target.value || null;
                            void save(() => updateDeliverablePlanPiece(db, piece.id, { assigneeId }));
                        }}>
                        <option value="">Unassigned</option>
                        {piece.assigneeId && !owners.some(o => o.id === piece.assigneeId) &&
                            <option value={piece.assigneeId} disabled>Unavailable member</option>}
                        {owners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
                    </select>
                </label>
                <label>
                    Due date
                    <input type="date" aria-label={`Due date for ${piece.title}`}
                        value={isDateString(dueOn) ? dueOn : ''} onChange={e => {
                            const dueOn = e.target.value || null;
                            void save(() => updateDeliverablePlanPiece(db, piece.id, { dueOn }));
                        }} />
                </label>
                <label>
                    Linked task
                    <select aria-label={`Linked task for ${piece.title}`}
                        value={piece.linkedTaskId ?? ''} disabled={!tasks}
                        onChange={e => {
                            const linkedTaskId = e.target.value || null;
                            void save(() => updateDeliverablePlanPiece(db, piece.id, { linkedTaskId }));
                        }}>
                        <option value="">{tasks ? 'No linked task' : 'Tasks unavailable'}</option>
                        {piece.linkedTaskId && !tasks?.some(task => task.id === piece.linkedTaskId) &&
                            <option value={piece.linkedTaskId} disabled>Unavailable task</option>}
                        {tasks?.map(task => <option key={task.id} value={task.id}>
                            {task.title}{task.status === 'done' ? ' (Done)' : ''}
                        </option>)}
                    </select>
                </label>
                {shipped ? (
                    <button type="button" className="planBtn" onClick={() => void save(() => reopenDeliverablePiece(db, piece.id))}>Reopen</button>
                ) : (
                    <button type="button" className="planBtn" onClick={() => { setError(''); setConfirming(true); }}>Mark shipped</button>
                )}
            </fieldset>
            {shipped && <div className="planMeta">
                {piece.shippedAt && <time dateTime={piece.shippedAt}>Shipped {pacificToday(new Date(piece.shippedAt))}</time>}
                {proof && <a href={proof.href} target="_blank" rel="noopener noreferrer">
                    View proof <ExternalLink aria-hidden="true" />
                </a>}
                {piece.proofNote && <span>{piece.proofNote}</span>}
            </div>}
            {error && <div role="alert" className="planError"><CircleAlert aria-hidden="true" />{error}</div>}
            {confirming && <DeliverablesPlanShippingForm db={db} piece={piece} onCancel={() => setConfirming(false)}
                onShipped={updated => { setConfirming(false); onChange(updated); }} />}
        </div>
    );
}
