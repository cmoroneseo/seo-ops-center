import { parseArgs } from 'node:util';
import { previewAutoTickUndo, undoAutoTicks } from '../../lib/guided-setup/auto-tick-undo';
import { createAdminClient } from '../../lib/supabase/admin';

const usage = 'Usage: node --import tsx scripts/guided-setup/undo-auto-ticks.ts --org-id <uuid> --client-id <uuid> [--since <ISO timestamp>] [--apply]';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function main() {
    const { values } = parseArgs({
        options: {
            'org-id': { type: 'string' },
            'client-id': { type: 'string' },
            since: { type: 'string' },
            apply: { type: 'boolean' },
            help: { type: 'boolean', short: 'h' },
        },
    });
    if (values.help) {
        console.log(usage);
        return;
    }

    const { 'org-id': organizationId, 'client-id': clientId, since, apply } = values;
    if (!organizationId || !uuid.test(organizationId) || !clientId || !uuid.test(clientId)) {
        throw new Error('--org-id and --client-id must be UUIDs');
    }
    if (since !== undefined && (
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(since)
        || !Number.isFinite(Date.parse(since))
    )) {
        throw new Error('--since must be an ISO timestamp with a time zone');
    }

    const admin = createAdminClient();
    const scope = { organizationId, clientId, since };
    const items = apply ? await undoAutoTicks(admin, scope) : await previewAutoTickUndo(admin, scope);
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', count: items.length, items }, null, 2));
}

main().catch(error => {
    console.error(error instanceof Error ? error.message : 'Unable to undo guided setup auto-ticks');
    process.exitCode = 1;
});
