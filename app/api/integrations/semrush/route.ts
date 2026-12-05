import { requireClientIntegrationManager } from '@/lib/security/tenant-authz';
import { listSemrushProjectsForOrganization, readSemrushSettings, saveSemrushSettings } from '@/lib/reports/semrush-config';
import { createSemrushSettingsHandler } from '@/lib/reports/semrush-settings';

export const dynamic = 'force-dynamic';

const handler = createSemrushSettingsHandler({
    authorize: requireClientIntegrationManager,
    read: readSemrushSettings,
    listProjects: listSemrushProjectsForOrganization,
    save: saveSemrushSettings,
});

export const { GET, PUT } = handler;
