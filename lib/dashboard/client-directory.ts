import { clientManagerId, identities, type ManagerIdentity } from '../workspace/client-managers';
import { DB_TO_APP_STATUS, matchesClientStatus, type ClientStatusFilter } from '../workspace/client-status-filter';

export interface DirectoryRow {
    id: string;
    name: string;
    domain: string | null;
    status: string | null;
    account_manager_id: string | null;
    account_manager_name: string | null;
    tier: number | null;
    engagement_model: string | null;
    setup_scope?: { mode: string } | null;
}

export function directoryClients(rows: DirectoryRow[], members: ManagerIdentity[], userId: string) {
    const assignments = rows.map(row => ({
        accountManagerId: row.account_manager_id ?? undefined,
        accountManager: row.account_manager_name?.trim() || 'Unassigned',
    }));
    const known = identities(assignments, members);
    const names = new Map(known.map(member => [member.id, member.name]));
    return rows.map((row, index) => {
        const assignment = assignments[index];
        const managerId = clientManagerId(assignment, known);
        const alias = assignment.accountManager;
        const manager = managerId ? names.get(managerId) || alias : alias;
        const status = row.status && Object.hasOwn(DB_TO_APP_STATUS, row.status)
            ? DB_TO_APP_STATUS[row.status] : null;
        return {
            id: row.id, name: row.name, domain: row.domain, status, tier: row.tier,
            engagement: row.setup_scope?.mode === 'deliverables' ? 'Deliverables' : row.engagement_model,
            manager, managerKey: managerId ?? 'name:' + alias.toLowerCase().replace(/\s+/g, ' '),
            mine: !!userId && managerId === userId,
            search: [row.name, row.domain, manager, alias].join(' ').toLowerCase(),
        };
    });
}

export type DirectoryClient = ReturnType<typeof directoryClients>[number];

export function filterDirectory(clients: DirectoryClient[], query: string, status: ClientStatusFilter,
    manager: string, mine: boolean) {
    const search = query.trim().toLowerCase();
    return clients.filter(c =>
        (c.status ? matchesClientStatus(c.status, status) : status === 'All') &&
        (!manager || c.managerKey === manager) && (!mine || c.mine) && c.search.includes(search));
}
