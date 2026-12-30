'use client';

import { useContext, useEffect, useState } from 'react';
import { OrganizationContext } from '@/components/providers/organization-provider';
import { isSeoCatchupEnabled } from '@/lib/seo-catchup/feature-flag';

type StatusRow = {
    status: string; statusLabel: string; remainingHours: number; progress: number;
    allowanceHours?: number; loggedHours?: number; normalHours?: number; budgetHours?: number;
    overBudget?: boolean; withinAllowance?: boolean; overBudgetHours?: number;
};

let cachedOrg = '';
let cachedClients: Record<string, StatusRow> = {};
let pending: Promise<Record<string, StatusRow>> | null = null;

async function loadStatuses(organizationId: string) {
    if (cachedOrg === organizationId && !pending) return cachedClients;
    if (pending && cachedOrg === organizationId) return pending;
    cachedOrg = organizationId;
    pending = fetch(`/api/catchup/status?organizationId=${encodeURIComponent(organizationId)}`, { cache: 'no-store' })
        .then(async response => {
            const data = response.ok ? await response.json() : { clients: {} };
            cachedClients = data.clients ?? {};
            pending = null;
            return cachedClients;
        })
        .catch(() => {
            pending = null;
            return cachedClients;
        });
    return pending;
}

export function useCatchupStatuses() {
    const org = useContext(OrganizationContext);
    const organization = org?.organization;
    const memberships = org?.memberships ?? [];
    const role = memberships.find(m => m.organizationId === organization?.id)?.role;
    const [clients, setClients] = useState<Record<string, StatusRow>>(cachedClients);
    useEffect(() => {
        if (!organization?.id || !role || !isSeoCatchupEnabled()) return;
        let active = true;
        void loadStatuses(organization.id).then(next => { if (active) setClients(next); });
        return () => { active = false; };
    }, [organization?.id, role]);
    return clients;
}

export function CatchupStatusBadge({ clientId }: { clientId: string }) {
    const statuses = useCatchupStatuses();
    const row = statuses[clientId];
    if (!row) return null;
    return (
        <span className={'catchupBadge ' + row.status}>
            <span className="catchupBadgeDot" aria-hidden="true" />
            {row.statusLabel}
        </span>
    );
}
