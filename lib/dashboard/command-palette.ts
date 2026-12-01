import { projectsHref } from '../projects/project-links';
import type { ClientProject, ProjectStatus } from '../types';

export const COMMAND_PALETTE_CLIENT_STATUSES: ProjectStatus[] = ['Active', 'Onboarding'];

export function matchPaletteClients<T extends Pick<ClientProject, 'clientName' | 'accountManager'>>(
    clients: readonly T[],
    query: string,
    limit = 5,
): T[] {
    const normalizedQuery = query.trim().toLowerCase();
    if (normalizedQuery.length < 2) return [];

    return clients.filter(client =>
        client.clientName.toLowerCase().includes(normalizedQuery) ||
        client.accountManager.toLowerCase().includes(normalizedQuery)
    ).slice(0, limit);
}

export interface TaskHit {
    id: string;
    clientId: string | null;
    title: string;
    clientName: string | null;
    statusLabel: string;
}

export interface ProjectHit extends TaskHit {
    clientId: string;
}

export interface OrgSearchHits {
    projects: ProjectHit[];
    tasks: TaskHit[];
}

export type CommandPaletteProjectItem = ProjectHit & { href: string };
export type CommandPaletteTaskItem = TaskHit & { href: string };

export function escapeLikePattern(text: string): string {
    return text.replace(/[\\%_]/g, '\\$&');
}

export function searchCommandResults({ projects, tasks }: OrgSearchHits) {
    return {
        projects: projects.map((project): CommandPaletteProjectItem => ({
            ...project,
            href: projectsHref(project.clientId, { projectId: project.id }),
        })),
        tasks: tasks.map((task): CommandPaletteTaskItem => ({
            ...task,
            href: `/tasks?task=${encodeURIComponent(task.id)}`,
        })),
    };
}
