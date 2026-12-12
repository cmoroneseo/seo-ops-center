import type { ClientProject } from '../types';
import type { WorkspaceClientOverview } from './client-overview-summary';

export type Health = WorkspaceClientOverview['health'];
export type DirectorySort =
    | 'clientName'
    | 'accountManager'
    | 'openTasks'
    | 'overdueTasks'
    | 'nextDueDate'
    | 'health';
export type Summaries = Record<string, WorkspaceClientOverview | undefined>;
const severity = { Healthy: 0, Watch: 1, Critical: 2 };
const names = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function directoryRows(
    clients: ClientProject[],
    summaries: Summaries | undefined,
    health: Health | null,
    key: DirectorySort,
    ascending: boolean,
) {
    function value(client: ClientProject) {
        const summary = summaries?.[client.id];
        if (key === 'clientName' || key === 'accountManager') return client[key]?.trim() || null;
        if (!summary) return null;
        return key === 'health' ? severity[summary.health] : summary[key];
    }
    return clients
        .filter((client) => !health || summaries?.[client.id]?.health === health)
        .sort((a, b) => {
            const left = value(a),
                right = value(b);
            if ((left == null) !== (right == null)) return left == null ? 1 : -1;
            const order =
                typeof left === 'number' && typeof right === 'number'
                    ? left - right
                    : names.compare(String(left), String(right));
            return (ascending ? order : -order) || names.compare(a.clientName, b.clientName);
        });
}
