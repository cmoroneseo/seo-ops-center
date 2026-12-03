import { requireClientIntegrationManager } from '@/lib/security/tenant-authz';
import { readSemrushSettings, saveSemrushSettings } from '@/lib/reports/semrush-config';
import { createSemrushSettingsHandler } from '@/lib/reports/semrush-settings';

export const dynamic = 'force-dynamic';

const handler = createSemrushSettingsHandler({
    authorize: requireClientIntegrationManager,
    read: readSemrushSettings,
    save: saveSemrushSettings,
});

export const { GET, PUT } = handler;
