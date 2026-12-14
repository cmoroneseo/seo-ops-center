'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { openOwnerOperation } from '@/app/(staff-preview)/experience/operations';
import { createClient } from '@/lib/supabase/client';
import { createTask } from '@/lib/supabase/tasks';
import { getClient } from '@/lib/supabase/clients';
import { getDeliverable } from '@/lib/supabase/deliverables';
import { listCampaignInitiatives } from '@/lib/supabase/campaign-initiatives';
import type { ClientProject, Deliverable } from '@/lib/types';
import type { CampaignInitiative } from '@/lib/campaign-workspace/initiatives';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

const NewTask = dynamic(() => import('../tasks/CreateTaskModal').then(m => m.CreateTaskModal));
const AddClient = dynamic(() => import('../workspace/AddClientModal').then(m => m.AddClientModal));
const EditClient = dynamic(() => import('../workspace/EditClientPanel').then(m => m.EditClientPanel));
const CreateDelivery = dynamic(() => import('../deliverables/CreateDeliverableModal').then(m => m.CreateDeliverableModal));
const EditDelivery = dynamic(() => import('../deliverables/DeliverableDetailPanel').then(m => m.DeliverableDetailPanel));
const Roadmap = dynamic(() => import('../campaign-workspace/InitiativeRoadmap').then(m => m.InitiativeRoadmap));

type Props = { access: { organizationId: string; userId: string } } & (
    { area: 'clients'; clientId?: string } |
    { area: 'deliverables'; clientId: string; month: string; itemId?: string } |
    { area: 'campaigns'; clientId: string; today: string; initiativeId?: string }
);
type Client = { id: string; name: string; domain: string | null };
type Panel =
    | { kind: 'add' }
    | { kind: 'task'; client: Client; initiative: CampaignInitiative }
    | { kind: 'client'; record: ClientProject; locked: boolean }
    | { kind: 'delivery'; client: Client; month: string; item: Deliverable | null; hasTask: boolean }
    | { kind: 'roadmap'; client: Client; today: string; rows: CampaignInitiative[]; selected: string | null; version: number };

export function OwnerOperation(props: Props) {
    const router = useRouter();
    const { organizationId, userId } = props.access;
    const [panel, setPanel] = useState<Panel | null>(null);
    const [pending, setPending] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState('');
    const label = props.area === 'clients' ? props.clientId ? 'Edit client' : 'New client'
        : props.area === 'campaigns' ? props.initiativeId ? 'Add task' : 'Manage roadmap' : props.itemId ? 'Edit deliverable' : 'New deliverable';

    function close() {
        setPanel(null);
        router.refresh();
    }

    async function open(selected: string | null = null) {
        if (pending) return;
        setPending(true);
        setSaved(false);
        setError('');
        try {
            const result = await openOwnerOperation(props.area, props.clientId ?? null);
            if (!result || result.userId !== userId || result.organizationId !== organizationId) throw new Error();
            const client: Client | null = result.client;
            if (!client && props.area === 'clients' && !props.clientId) return setPanel({ kind: 'add' });
            if (!client || client.id !== props.clientId) throw new Error();
            if (props.area === 'clients') {
                const record = await getClient(organizationId, client.id);
                if (!record) throw new Error();
                setPanel({ kind: 'client', record, locked: result.locked });
            } else if (props.area === 'deliverables') {
                const item = props.itemId ? await getDeliverable(organizationId, props.itemId) : null;
                if (props.itemId && (!item || item.clientId !== client.id || item.month !== props.month)) throw new Error();
                let hasTask = false;
                if (item) {
                    const db = createClient();
                    if (!db) throw new Error();
                    const linked = await db.from('tasks').select('id').eq('organization_id', organizationId)
                        .eq('client_id', client.id).eq('deliverable_id', item.id).limit(1);
                    if (linked.error || !linked.data) throw new Error();
                    hasTask = linked.data.length > 0;
                }
                setPanel({ kind: 'delivery', client, month: props.month, item, hasTask });
            } else {
                const { unavailable, initiatives } = await listCampaignInitiatives(client.id);
                if (unavailable || initiatives.some(i => i.organizationId !== organizationId || i.clientId !== client.id)) throw new Error();
                if (props.initiativeId) {
                    const initiative = initiatives.find(row => row.id === props.initiativeId);
                    if (!initiative) throw new Error();
                    return setPanel({ kind: 'task', client, initiative });
                }
                setPanel({ kind: 'roadmap', client, rows: initiatives, today: props.today, selected,
                    version: panel?.kind === 'roadmap' ? panel.version + 1 : 0 });
            }
        } catch {
            setPanel(null);
            setError('Could not open the latest record. Reload and try again.');
        } finally {
            setPending(false);
        }
    }

    return <>
        <button type="button" className="ownerOperation" onClick={() => void open()} aria-disabled={pending}>
            {pending ? 'Loading…' : label}
        </button>
        {saved && <small role="status">Task linked to initiative</small>}
        {error && <small role="alert">{error}</small>}
        {panel && createPortal(<div className="staff-canvas contents">
            {panel.kind === 'task' && <NewTask isOpen onClose={close} organizationId={organizationId}
                currentUserId={userId} defaultClientId={panel.client.id} defaultClientName={panel.client.name}
                defaultTitle={panel.initiative.title} linkedInitiative={panel.initiative.title}
                createTask={draft => draft.clientId === panel.client.id && draft.organizationId === organizationId
                    ? createTask({ ...draft, initiativeId: panel.initiative.id })
                    : Promise.resolve({ success: false, error: 'Client changed. Reopen this initiative.' })}
                onCreated={() => setSaved(true)} />}
            {panel.kind === 'add' && <AddClient isOpen onClose={close} onSuccess={() => router.refresh()} />}
            {panel.kind === 'client' && <EditClient client={panel.record} launchDateLocked={panel.locked}
                onClose={close} onSaved={() => router.refresh()} />}
            {panel.kind === 'delivery' && (panel.item
                ? <EditDelivery isOpen organizationId={organizationId} deliverable={panel.item} alreadyLinked={panel.hasTask} clientName={panel.client.name}
                    clientDomain={panel.client.domain} onClose={close}
                    onUpdated={item => setPanel(current => current?.kind === 'delivery' ? { ...current, item } : current)} />
                : <CreateDelivery isOpen organizationId={organizationId} clientId={panel.client.id}
                    clientDomain={panel.client.domain} defaultMonth={panel.month} onClose={close}
                    onCreated={item => {
                        if (item.month && item.month !== panel.month)
                            router.push('/experience/deliverables?' + new URLSearchParams({ client: panel.client.id, month: item.month }));
                    }} />)}
            {panel.kind === 'roadmap' && <Dialog open onOpenChange={value => { if (!value && !pending) close(); }}>
                <DialogContent className="max-h-[90dvh] overflow-y-auto bg-white text-zinc-900 sm:max-w-6xl" aria-describedby={undefined}>
                    <DialogTitle>{panel.client.name} · Roadmap</DialogTitle>
                    <Roadmap clientId={panel.client.id} organizationId={organizationId} today={panel.today}
                        initiatives={panel.rows} message={null} reloadToken={panel.version} selectedId={panel.selected}
                        onSelect={selected => setPanel({ ...panel, selected })} onSaved={id => void open(id)} />
                </DialogContent>
            </Dialog>}
        </div>, document.body)}
    </>;
}
