'use client';

import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useOrganization } from '@/components/providers/organization-provider';
import { DeliverablesScopeList } from '@/components/workspace/DeliverablesScopeList';
import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import {
    buildDeliverablesPeriodSummary, formatPeriodLabel, monthPeriodKey, quarterPeriodKey, type DeliverablePlanPiece,
} from '@/lib/deliverables-plan/tracking';
import {
    ensureDeliverablesPlanPieces, readDeliverablesPlanPieces, reopenDeliverablePiece, updateDeliverablePlanPiece,
} from '@/lib/deliverables-plan/tracking-db';
import { deliverableCadenceLabels } from '@/lib/deliverables-plan/types';
import { isDateString, pacificToday } from '@/lib/deliverables-timeline/months';
import { parseHttpUrl } from '@/lib/search-reporting/proof';
import { createClient } from '@/lib/supabase/client';
import { getCommitments } from '@/lib/supabase/commitments';
import { getOrganizationMembers } from '@/lib/supabase/organizations';
import type { ClientProject } from '@/lib/types';
import { ShippingForm } from './ShippingForm';

type PlanClient = Pick<ClientProject, 'id' | 'clientName' | 'organizationId' | 'status' | 'setupScope'>;
type Owner = { id: string; name: string };

// All clients in the approved list share a roster. Only share in-flight reads.
const rosters = new Map<string, Promise<Owner[]>>();
function loadOwners(org: string) {
    const pending = rosters.get(org);
    if (pending) return pending;
    const request = getOrganizationMembers(org)
        .then(members => members.filter(member => member.role !== 'viewer')
            .map(({ userId, user }) => ({ id: userId, name: user.fullName || user.email })))
        .finally(() => rosters.delete(org));
    rosters.set(org, request);
    return request;
}

async function loadTrackingPeriod(client: Pick<PlanClient, 'id' | 'organizationId'>, date: string, readOnly: boolean) {
    const db = createClient();
    if (!db) throw new Error('Tracking unavailable.');
    const [pieces, commitments, owners] = await Promise.all([
        readOnly
            ? readDeliverablesPlanPieces(db, client.id, [monthPeriodKey(date), quarterPeriodKey(date), 'one_time'])
            : ensureDeliverablesPlanPieces(db, client.id, date),
        getCommitments(client.organizationId, { clientId: client.id, throwOnError: true }),
        readOnly ? [] : loadOwners(client.organizationId),
    ]);
    return { db, pieces, commitments, owners };
}

type Props = {
    client: PlanClient;
    variant?: 'classic' | 'approved';
    initialMonth?: string;
    readOnly?: boolean;
    loadPeriod?: typeof loadTrackingPeriod;
};

export function DeliverablesPlanTracker(props: Props) {
    if (!deliverablesPlanEnabled() || props.client.setupScope?.mode !== 'deliverables') return null;
    return <PlanWorkspace key={props.client.id} {...props} />;
}

function PlanWorkspace({ client, variant = 'classic', initialMonth, readOnly, loadPeriod = loadTrackingPeriod }: Props) {
    const { organization, memberships } = useOrganization();
    const role = memberships.find(m => m.organizationId === client.organizationId)?.role;
    const review = readOnly || !role || role === 'viewer';
    const [month, setMonth] = useState(() => initialMonth ?? monthPeriodKey(pacificToday()));
    const [retry, setRetry] = useState(0);
    const active = client.status === 'Active';
    if (organization?.id !== client.organizationId) return null;

    return (
        <article className={`native min-w-0 border border-border bg-card text-sm leading-normal text-foreground ${variant === 'approved' ? 'rounded-[14px]' : 'rounded-xl shadow-sm'}`}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <h2 className="min-w-0 text-base font-semibold [overflow-wrap:anywhere]">
                    {variant === 'approved' && `${client.clientName} · `}
                    {active ? 'Promised vs shipped' : 'Promised deliverables'}
                </h2>
                {active && (review ? <span className="text-muted-foreground">{formatPeriodLabel(month)}</span> :
                    <input type="month" aria-label={`Tracking month for ${client.clientName}`} value={month}
                        className="min-w-0 max-w-full rounded-md border border-border bg-card px-3 py-2"
                        onChange={event => {
                            const next = event.target.value;
                            if (isDateString(next + '-01')) setMonth(next);
                        }} />)}
            </div>
            {active ? (
                <Period key={JSON.stringify([month, review, retry, client.setupScope?.deliverables])}
                    client={client} date={month + '-01'} readOnly={review} loadPeriod={loadPeriod}
                    retry={() => setRetry(value => value + 1)} />
            ) : (
                <div className="px-5 pb-4">
                    <div className="mb-2 text-muted-foreground">Trackable items generate automatically when this client becomes active.</div>
                    <DeliverablesScopeList lines={client.setupScope?.deliverables ?? []} />
                </div>
            )}
        </article>
    );
}

type PeriodData = Awaited<ReturnType<typeof loadTrackingPeriod>>;

function Period({ client, date, readOnly, loadPeriod, retry }: {
    client: PlanClient; date: string; readOnly: boolean; loadPeriod: typeof loadTrackingPeriod; retry: () => void;
}) {
    const [data, setData] = useState<PeriodData | null>(null);
    const [failed, setFailed] = useState(false);
    const { id, organizationId } = client;
    useEffect(() => {
        let cancelled = false;
        loadPeriod({ id, organizationId }, date, readOnly).then(
            result => { if (!cancelled) setData(result); },
            () => { if (!cancelled) setFailed(true); },
        );
        return () => { cancelled = true; };
    }, [id, organizationId, date, readOnly, loadPeriod]);

    const lines = client.setupScope?.deliverables ?? [];
    if (!data) return (
        <div className="px-5 pb-4">
            {!failed ? <div role="status" className="text-muted-foreground">Loading progress…</div> :
                !readOnly && <div role="alert">Tracking is unavailable. <button type="button" className="underline" onClick={retry}>Try again</button></div>}
            <DeliverablesScopeList lines={lines} />
        </div>
    );

    const summary = buildDeliverablesPeriodSummary(lines, data.commitments, data.pieces, date);
    function replacePiece(updated: DeliverablePlanPiece) {
        setData(current => current && ({
            ...current, pieces: current.pieces.map(piece => piece.id === updated.id ? updated : piece),
        }));
    }

    return (
        <>
            <div className="flex flex-wrap items-center gap-3 px-5 pb-4">
                <strong aria-live="polite" className="font-medium tabular-nums">{summary.shipped} of {summary.promised} shipped this period</strong>
                <div className="h-1.5 w-32 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <div className="h-full rounded-full bg-primary" style={{ width: `${summary.promised ? 100 * (1 - summary.remaining / summary.promised) : 0}%` }} />
                </div>
            </div>
            {summary.lines.map(line => (
                <div key={line.periodKey + ':' + line.lineId} className="border-t border-border">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 bg-muted/50 px-5 py-3">
                        <h3 className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                            {line.title} · {deliverableCadenceLabels[line.cadence]}
                            {line.cadence !== 'one_time' && <span className="font-normal text-muted-foreground"> · {formatPeriodLabel(line.periodKey)}</span>}
                        </h3>
                        <span className="font-medium tabular-nums">{line.shipped} / {line.promised} shipped</span>
                    </div>
                    {!readOnly && <div className="divide-y divide-border px-5">
                        {line.pieces.map(piece => <PieceRow key={piece.id} db={data.db} piece={piece} owners={data.owners} onChange={replacePiece} />)}
                    </div>}
                </div>
            ))}
        </>
    );
}

const field = 'min-h-9 min-w-0 max-w-full rounded-md border border-border bg-card px-2 text-sm text-foreground';

function PieceRow({ db, piece, owners, onChange }: {
    db: SupabaseClient; piece: DeliverablePlanPiece; owners: Owner[]; onChange: (piece: DeliverablePlanPiece) => void;
}) {
    const [confirming, setConfirming] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const shipped = piece.stage === 'published';
    const proof = shipped && parseHttpUrl(piece.proofUrl);

    async function save(change: () => Promise<DeliverablePlanPiece>) {
        setSaving(true);
        setError('');
        try {
            onChange(await change());
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save this change. Please try again.');
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="py-4">
            <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 basis-48">
                    <div className="mb-1 font-medium [overflow-wrap:anywhere]">{piece.title}</div>
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${shipped
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'bg-blue-500/10 text-blue-700 dark:text-blue-300'}`}>
                        {shipped ? 'Shipped' : 'In progress'}
                    </span>
                </div>
                <fieldset disabled={saving || confirming} className="flex min-w-0 flex-wrap items-end gap-3">
                    <div className="grid min-w-0 gap-1">
                        <span className="text-xs text-muted-foreground">Owner</span>
                        <select aria-label={`Owner for ${piece.title}`} className={field + ' w-40'} value={piece.assigneeId ?? ''}
                            onChange={e => {
                                const assigneeId = e.target.value || null;
                                void save(() => updateDeliverablePlanPiece(db, piece.id, { assigneeId }));
                            }}>
                            <option value="">Unassigned</option>
                            {piece.assigneeId && !owners.some(o => o.id === piece.assigneeId) &&
                                <option value={piece.assigneeId} disabled>Unavailable member</option>}
                            {owners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
                        </select>
                    </div>
                    <div className="grid min-w-0 gap-1">
                        <span className="text-xs text-muted-foreground">Due date</span>
                        <input type="date" aria-label={`Due date for ${piece.title}`} className={field}
                            value={piece.dueOn ?? ''} onChange={e => {
                                const dueOn = e.target.value || null;
                                void save(() => updateDeliverablePlanPiece(db, piece.id, { dueOn }));
                            }} />
                    </div>
                    {shipped ? (
                        <button type="button" className="min-h-9 w-28 text-muted-foreground hover:underline"
                            onClick={() => void save(() => reopenDeliverablePiece(db, piece.id))}>Reopen</button>
                    ) : (
                        <button type="button" className="min-h-9 w-28 rounded-md bg-primary/10 font-medium text-primary hover:bg-primary/15"
                            onClick={() => { setError(''); setConfirming(true); }}>Mark shipped</button>
                    )}
                </fieldset>
            </div>
            {shipped && <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {piece.shippedAt && <time dateTime={piece.shippedAt}>Shipped {pacificToday(new Date(piece.shippedAt))}</time>}
                {proof && <a href={proof.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline">
                    View proof <ExternalLink className="size-3" aria-hidden />
                </a>}
                {piece.proofNote && <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{piece.proofNote}</span>}
            </div>}
            {error && <div role="alert" className="mt-2 text-destructive">{error}</div>}
            {confirming && <ShippingForm db={db} piece={piece} onCancel={() => setConfirming(false)}
                onShipped={updated => { setConfirming(false); onChange(updated); }} />}
        </div>
    );
}
