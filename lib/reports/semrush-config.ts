import 'server-only';

import { createAdminClient } from '@/lib/supabase/admin';
import { upsertIntegration } from '@/lib/supabase/integrations';
import { listSemrushProjects } from './position-tracking-semrush-provider';
import { parseSemrushProjectId, semrushApiKeyForOrganization, type SemrushSettingsScope } from './semrush-settings';

async function readProjectId(organizationId: string, clientId: string) {
    const { data, error } = await createAdminClient().from('client_integrations')
        .select('project_id:credentials->>project_id')
        .eq('organization_id', organizationId).eq('client_id', clientId)
        .eq('service', 'semrush').eq('sync_status', 'active').maybeSingle();
    if (error) throw new Error('Unable to load the Semrush project configuration.');
    return parseSemrushProjectId(data?.project_id);
}

export async function loadSemrushClientConfig(organizationId: string, clientId: string): Promise<{ apiKey: string; projectId: string } | null> {
    const apiKey = semrushApiKeyForOrganization(organizationId, process.env);
    if (!apiKey) return null;
    const projectId = await readProjectId(organizationId, clientId);
    return projectId ? { apiKey, projectId } : null;
}

export async function readSemrushSettings({ organizationId, clientId }: SemrushSettingsScope) {
    return {
        projectId: await readProjectId(organizationId, clientId),
        accountConfigured: !!semrushApiKeyForOrganization(organizationId, process.env),
    };
}

export async function listSemrushProjectsForOrganization({ organizationId }: SemrushSettingsScope) {
    const apiKey = semrushApiKeyForOrganization(organizationId, process.env);
    return apiKey ? listSemrushProjects(apiKey) : null;
}

export async function saveSemrushSettings(scope: SemrushSettingsScope, projectId: string) {
    const saved = await upsertIntegration({
        organizationId: scope.organizationId,
        clientId: scope.clientId,
        service: 'semrush',
        credentials: { project_id: projectId },
        connectedBy: scope.userId,
    });
    return saved.success;
}
