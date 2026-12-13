import type { ProjectStatus } from '../types';

export type ClientStatusFilter = ProjectStatus | 'Current' | 'All';

export const DEFAULT_CLIENT_STATUS_FILTER: ClientStatusFilter = 'Current';

export function matchesClientStatus(status: ProjectStatus, filter: ClientStatusFilter): boolean {
    if (filter === 'All') return true;
    if (filter === 'Current') return status === 'Active' || status === 'Onboarding';
    return status === filter;
}

export const DB_TO_APP_STATUS: Record<string, ProjectStatus> = {
    active: 'Active',
    inactive: 'Cancelled',
    pending: 'Onboarding',
    paused: 'Paused',
    onboarding: 'Onboarding',
};
