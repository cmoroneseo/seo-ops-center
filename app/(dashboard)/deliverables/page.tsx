'use client';

import { ModalFocusScope } from '@/components/ui/modal-focus-scope';
import {Delivery} from '@/components/approved/Delivery';
import { ExperienceContext } from '@/components/dashboard/ExperienceContext';
import { deliveryProgress } from '@/lib/dashboard/work';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
    Package, PackageCheck, ChevronLeft, ChevronRight,
    Factory, AlertTriangle, Percent, X, Calendar, User as UserIcon,
} from 'lucide-react';
import { deliverableTypeLabel } from '@/lib/copy/labels';
import { getDeliverable } from '@/lib/supabase/deliverables';
import { cn } from '@/lib/utils';
import { Deliverable, DeliverableType } from '@/lib/types';
import { useOrganization } from '@/components/providers/organization-provider';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { useClients } from '@/lib/hooks/use-clients';
import { getFulfillmentMatrix, FulfillmentMatrixData, daysLeftInMonth } from '@/lib/supabase/fulfillment';
import { formatPromisedTotal } from '@/lib/deliverables/fulfillment-cells';
import { KPICard } from '@/components/dashboard/KPICard';
import { FulfillmentMatrix } from '@/components/deliverables/FulfillmentMatrix';
import { AtRiskRail } from '@/components/deliverables/AtRiskRail';
import { DeliverableDetailPanel } from '@/components/deliverables/DeliverableDetailPanel';
import {
    monthKey, monthDisplay, statusBadgeClass, typeIcon, typeIconClass,
} from '@/components/deliverables/deliverable-ui';

import { isMyClient } from '@/lib/workspace/client-managers';
import { useManagerIdentities } from '@/lib/hooks/use-manager-identities';

type Lens = 'queue' | 'clients' | 'agency';
const DELIVERED = ['Approved', 'Published'];

export default function DeliverablesPage() {
    const [matrix,setMatrix]=useState(false);
    const pilot = useContext(ExperienceContext);
    const { organization } = useOrganization();
    const { userId, displayName, email, isOwner } = useCurrentMember();
    const { clients } = useClients({ statuses: ['Active', 'Onboarding'] });
    const managerMembers = useManagerIdentities(organization?.id);

    const [monthOffset, setMonthOffset] = useState(0);
    const month = monthKey(monthOffset);
    const [data, setData] = useState<FulfillmentMatrixData | null>(null);
    const [lens, setLens] = useState<Lens | null>(null);
    const [selection, setSelection] = useState<{ org: string; item: Deliverable } | null>(null);
    const cellSelection = useRef<typeof selection>(null);
    const recordId = useSearchParams().get('deliverable');
    const recordOrganizationId = organization?.id;
    const selected = selection && selection.org === recordOrganizationId &&
        (!pilot || selection.item.id === recordId) ? selection.item : null;
    const [cellFilter, setCellFilter] = useState<{ clientId: string; type: DeliverableType } | null>(null);

    const [recordError, setRecordError] = useState('');
    const [loadingRecord, setLoadingRecord] = useState(false);
    useEffect(() => {
        let cancelled = false;
        const local = cellSelection.current;
        cellSelection.current = null;
        setRecordError('');
        setLoadingRecord(false);
        if (!recordOrganizationId || !recordId) {
            setSelection(null);
            return;
        }
        if (local?.org === recordOrganizationId && local.item.id === recordId) {
            setSelection(local);
            return;
        }
        setSelection(null);
        setLoadingRecord(true);
        getDeliverable(recordOrganizationId, recordId).then(record => {
            if (cancelled) return;
            if (record) setSelection({ org: recordOrganizationId, item: record });
            else setRecordError('This deliverable is unavailable in the current organization.');
        }).catch(() => {
            if (!cancelled) setRecordError('The deliverable could not be loaded. Refresh to retry.');
        }).finally(() => {
            if (!cancelled) setLoadingRecord(false);
        });
        return () => { cancelled = true; };
    }, [recordOrganizationId, recordId]);

    const openRecord = (item: Deliverable) => {
        if (!recordOrganizationId) return;
        const next = { org: recordOrganizationId, item };
        setSelection(next);
        if (!pilot || item.id === recordId) return;
        cellSelection.current = next;
        const url = new URL(window.location.href);
        url.searchParams.set('deliverable', item.id);
        window.history.replaceState(null, '', url);
    };
    const closeRecord = () => {
        cellSelection.current = null;
        setSelection(null);
        setRecordError('');
        const url = new URL(window.location.href);
        url.searchParams.delete('deliverable');
        window.history.replaceState(null, '', url);
    };

    // Default lens by role once membership resolves
    useEffect(() => {
        if (lens === null && userId) setLens(isOwner ? 'agency' : 'queue');
    }, [userId, isOwner, lens]);

    const [revision, refresh] = useState(0);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        setData(null);
        setCellFilter(null);
    }, [recordOrganizationId, month]);

    useEffect(() => {
        if (!recordOrganizationId) return;
        let cancelled = false;
        setFailed(false);
        getFulfillmentMatrix(recordOrganizationId, month).then(next => {
            if (!cancelled) setData(next);
        }).catch(() => { if (!cancelled) setFailed(true); });
        return () => { cancelled = true; };
    }, [recordOrganizationId, month, revision]);

    const clientNameById = useMemo(
        () => new Map(clients.map((c) => [c.id, c.clientName])),
        [clients],
    );
    const clientDomainById = useMemo(
        () => new Map(clients.map((c) => [c.id, c.domain ?? null])),
        [clients],
    );

    const activeLens: Lens = lens ?? 'agency';

    // Lens-scoped data
    const myClientIds = useMemo(
        () => new Set(clients.filter((c) => isMyClient(c, {id:userId,name:displayName,email}, clients, managerMembers)).map((c) => c.id)),
        [clients, userId, displayName, email, managerMembers],
    );
    const deliverables = data?.deliverables ?? [];
    const lensDeliverables = activeLens === 'queue'
        ? deliverables.filter((d) => d.assigneeId === userId)
        : activeLens === 'clients'
            ? deliverables.filter((d) => myClientIds.has(d.clientId))
            : deliverables;
    const lensCells = activeLens === 'clients'
        ? (data?.cells ?? []).filter((c) => myClientIds.has(c.clientId))
        : (data?.cells ?? []);
    const lensClients = (activeLens === 'clients'
        ? clients.filter((c) => myClientIds.has(c.id))
        : clients
    ).map((c) => ({ id: c.id, name: c.clientName, accountManager: c.accountManager }));

    // KPIs
    const daysLeft = daysLeftInMonth(month);
    const today = new Date().toISOString().slice(0, 10);
    const promisedLabel = formatPromisedTotal(data ? lensCells : null);
    const promised = promisedLabel === '—' ? null : Number(promisedLabel);
    const delivered = lensDeliverables.filter((d) => DELIVERED.includes(d.status)).length;
    const inProduction = lensDeliverables.filter((d) => ['In Progress', 'Review'].includes(d.status)).length;
    const overdueCount = lensDeliverables.filter(
        (d) => d.dueDate && String(d.dueDate).slice(0, 10) < today && !DELIVERED.includes(d.status),
    ).length;
    const fulfillmentPct = promised != null && promised > 0 ? Math.round((delivered / promised) * 100) : null;

    const queue = activeLens === 'queue';
    const total = queue ? lensDeliverables.length : promised;
    const progress = deliveryProgress(delivered, total);

    // Cell drill-down list
    const cellItems = cellFilter
        ? deliverables.filter((d) => d.clientId === cellFilter.clientId && d.type === cellFilter.type)
        : [];

    const onUpdated = (d: Deliverable) => {
        setData((prev) => prev ? { ...prev, deliverables: prev.deliverables.map((x) => x.id === d.id ? d : x) } : prev);
        if (recordOrganizationId && d.id === selected?.id) setSelection({ org: recordOrganizationId, item: d });
        if (pilot) refresh(value => value + 1);
    };

    return (
        <>
        {loadingRecord && <p role="status">Loading deliverable…</p>}
        {pilot && !matrix && !failed && !recordError ?
          <Delivery key={organization?.id} clients={clients} items={data?.deliverables} month={monthDisplay(month)} manage={()=>setMatrix(true)} open={openRecord}/> :
        <div data-work={pilot ? "delivery" : undefined} className="space-y-6">
            {pilot&&<button className="text-primary text-sm" onClick={()=>{setRecordError('');closeRecord();setMatrix(false)}}>← Monthly deliverables</button>}
            {recordError && <p role="alert" className="text-sm text-destructive">{recordError}</p>}
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight neon-gradient-text flex items-center gap-2">
                        <PackageCheck className="h-7 w-7" />
                        Deliverables
                    </h1>
                    <p className="text-sm text-muted-foreground mt-1">
                        {pilot ? 'Track monthly commitments, deadlines and completed work.' : 'Promised vs delivered across every client agreement'}
                    </p>
                </div>
                <div data-delivery-controls="" className="flex items-center gap-3">
                    {/* Lens switcher */}
                    <div className="flex bg-card rounded-lg p-1 border border-border">
                        {([
                            { key: 'queue', label: 'My Queue' },
                            { key: 'clients', label: 'My Clients' },
                            { key: 'agency', label: 'Agency' },
                        ] as { key: Lens; label: string }[]).map((l) => (
                            <button
                                key={l.key} aria-pressed={activeLens === l.key}
                                onClick={() => setLens(l.key)}
                                className={cn(
                                    'px-3 py-1.5 text-xs font-medium rounded transition-all',
                                    activeLens === l.key
                                        ? 'bg-primary text-primary-foreground shadow-sm'
                                        : 'text-muted-foreground hover:text-foreground',
                                )}
                            >
                                {l.label}
                            </button>
                        ))}
                    </div>
                    {/* Month switcher */}
                    <div className="flex items-center gap-1 bg-card rounded-lg p-1 border border-border">
                        <button type="button" aria-label="Previous month" onClick={() => setMonthOffset((o) => o - 1)} className="p-1.5 rounded text-muted-foreground hover:text-foreground transition-colors">
                            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                        </button>
                        <span className="text-sm font-medium px-1 min-w-[130px] text-center">{monthDisplay(month)}</span>
                        <button type="button" aria-label="Next month" onClick={() => setMonthOffset((o) => o + 1)} className="p-1.5 rounded text-muted-foreground hover:text-foreground transition-colors">
                            <ChevronRight aria-hidden="true" className="h-4 w-4" />
                        </button>
                    </div>
                    {pilot ? <Link href="/tasks" className="text-sm font-medium text-primary">Tasks →</Link> : <p className="text-xs text-muted-foreground">Deliverables are generated daily.</p>}
                </div>
            </div>

            {failed && <p role="alert">Could not refresh deliverables. <button onClick={() => refresh(value => value + 1)}>Retry</button></p>}
            {pilot ? (
                <section className="ops-delivery-summary" aria-label="Monthly delivery progress">
                    <div>
                        <span>{queue ? 'Assigned work completed' : 'Commitments fulfilled'}</span>
                        <strong>{data && progress !== null ? progress + '%' : '—'}</strong>
                        <div className="ops-meter" aria-hidden="true"><i style={{width: Math.min(progress ?? 0, 100) + '%'}} /></div>
                        <small>{daysLeft} days left in {monthDisplay(month)}</small>
                    </div>
                    {([
                        [queue ? 'Assigned' : 'Promised', total, Package],
                        ['Delivered', delivered, PackageCheck],
                        ['In progress', inProduction, Factory],
                        ['Overdue', overdueCount, AlertTriangle],
                    ] as const).map(([label, value, Icon]) => (
                        <div key={label} data-late={label === 'Overdue' && overdueCount > 0}>
                            <span><Icon size={16}/>{label}</span>
                            <strong>{data ? value ?? '—' : '—'}</strong>
                        </div>
                    ))}
                </section>
            ) : (
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <KPICard title="Promised" value={promisedLabel} change={monthDisplay(month)} trend="neutral" icon={Package} />
                <KPICard title="Delivered" value={data ? String(delivered) : '—'} change={promised != null && promised > 0 ? `of ${promised}` : ''} trend={promised != null && delivered >= promised && promised > 0 ? 'up' : 'neutral'} icon={PackageCheck} />
                <KPICard title="In progress" value={data ? String(inProduction) : '—'} change="" trend="neutral" icon={Factory} />
                <KPICard title="Overdue" value={data ? String(overdueCount) : '—'} change="" trend={overdueCount > 0 ? 'down' : 'neutral'} icon={AlertTriangle} />
                <KPICard title="Share of promised work delivered" value={fulfillmentPct === null ? '—' : `${fulfillmentPct}%`} change={`${daysLeft} days left`} trend={fulfillmentPct !== null && fulfillmentPct >= 100 ? 'up' : 'neutral'} icon={Percent} />
            </div>

            )}
            {pilot && !data ? (!failed && <p role="status">Loading monthly work…</p>) : (
            /* Matrix + rail */
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2">
                    {activeLens === 'queue' ? (
                        <div className="rounded-xl border border-border bg-card overflow-hidden">
                            <div className="p-4 border-b border-border bg-muted/30">
                                <h3 className="font-semibold flex items-center gap-2">
                                    <UserIcon className="h-4 w-4 text-primary" />
                                    My Queue — {monthDisplay(month)}
                                </h3>
                            </div>
                            <div className="p-4 space-y-2">
                                {lensDeliverables.length === 0 ? (
                                    <div className="flex flex-col items-center justify-center py-10 text-muted-foreground text-center">
                                        <PackageCheck className="h-10 w-10 mb-2 opacity-20" />
                                        <p className="text-sm font-medium">Nothing assigned to you this month</p>
                                    </div>
                                ) : (
                                    [...lensDeliverables]
                                        .sort((a, b) => String(a.dueDate ?? '9999').localeCompare(String(b.dueDate ?? '9999')))
                                        .map((d) => (
                                            <button
                                                key={d.id}
                                                onClick={() => openRecord(d)}
                                                className="w-full text-left border border-border/50 rounded-lg p-3 hover:bg-muted/30 transition-all flex items-center gap-3"
                                            >
                                                <div className={cn('p-2 rounded-md shrink-0', typeIconClass(d.type))}>
                                                    {typeIcon(d.type)}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="text-sm font-medium truncate">{d.title}</div>
                                                    <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                                                        <span>{clientNameById.get(d.clientId) ?? '—'}</span>
                                                        {d.dueDate && (
                                                            <span className="flex items-center gap-1">
                                                                <Calendar className="h-3 w-3" />
                                                                {new Date(String(d.dueDate) + 'T00:00:00').toLocaleDateString()}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                                <span className={cn('px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border whitespace-nowrap', statusBadgeClass(d.status))}>
                                                    {d.status}
                                                </span>
                                            </button>
                                        ))
                                )}
                            </div>
                        </div>
                    ) : (
                        <FulfillmentMatrix
                            clients={lensClients}
                            cells={lensCells}
                            daysLeftInMonth={daysLeft}
                            onCellClick={(clientId, type) => setCellFilter({ clientId, type })}
                        />
                    )}
                </div>
                <AtRiskRail
                    deliverables={lensDeliverables}
                    clientNameById={clientNameById}
                    onItemClick={openRecord}
                />
            </div>

            )}
            {/* Cell drill-down slide-over */}
            {cellFilter && (
                <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-sm" onClick={() => setCellFilter(null)}>
                    <ModalFocusScope label="Deliverables for this month" onEscape={() => setCellFilter(null)}>
                    <div
                        className="w-full max-w-sm h-full bg-card border-l border-border shadow-xl overflow-y-auto animate-in slide-in-from-right duration-200"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="sticky top-0 flex items-center justify-between p-4 border-b border-border/50 bg-card">
                            <h3 className="font-semibold text-sm">
                                {clientNameById.get(cellFilter.clientId) ?? 'Client'} — {deliverableTypeLabel(cellFilter.type)}
                            </h3>
                            <button onClick={() => setCellFilter(null)} className="text-muted-foreground hover:text-foreground transition-colors">
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                        <div className="p-4 space-y-2">
                            {cellItems.map((d) => (
                                <button
                                    key={d.id}
                                    onClick={() => openRecord(d)}
                                    className="w-full text-left border border-border/50 rounded-lg p-3 hover:bg-muted/30 transition-all"
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <span className="text-sm font-medium truncate">{d.title}</span>
                                        <span className={cn('px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border whitespace-nowrap', statusBadgeClass(d.status))}>
                                            {d.status}
                                        </span>
                                    </div>
                                    {d.dueDate && (
                                        <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                                            <Calendar className="h-3 w-3" />
                                            Due {new Date(String(d.dueDate) + 'T00:00:00').toLocaleDateString()}
                                        </div>
                                    )}
                                </button>
                            ))}
                            {cellItems.length === 0 && (
                                <p className="text-sm text-muted-foreground italic text-center py-6">No deliverables yet</p>
                            )}
                        </div>
                    </div>
                    </ModalFocusScope>
                </div>
            )}

        </div>}
            <DeliverableDetailPanel
                key={selected?.id}
                deliverable={selected}
                isOpen={selected !== null}
                onClose={closeRecord}
                onUpdated={onUpdated}
                onDeleted={(id) => {
                    setData((prev) => prev ? { ...prev, deliverables: prev.deliverables.filter((d) => d.id !== id) } : prev);
                    if (pilot) refresh(value => value + 1);
                }}
                organizationId={organization?.id ?? ''}
                clientName={selected ? clientNameById.get(selected.clientId) : undefined}
                clientDomain={selected ? clientDomainById.get(selected.clientId) : undefined}
            />
        </>
    );
}
