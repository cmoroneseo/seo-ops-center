import { parseArgs } from 'node:util';
import { isGscQuotaError } from '@/lib/gsc/backfill';
import { GSC_AI_START_DATE } from '@/lib/gsc/ai-scope';
import { backfillGscAiProperty } from '@/lib/gsc/ai-sync';
import { gscAiSearchEnabled } from '@/lib/gsc/flags';
import { finalHistoryDate, historyDates } from '@/lib/gsc/history';
import { createAdminClient } from '@/lib/supabase/admin';
import { connectedGscProperties, gscAiDayWriter } from '@/lib/supabase/gsc-ai';
import { getGoogleAccessToken } from '@/lib/sync/token';

async function main() {
    const { values } = parseArgs({
        options: {
            'dry-run': { type: 'boolean' },
            'client-id': { type: 'string' },
            start: { type: 'string' },
            end: { type: 'string' },
        },
    });
    const dryRun = values['dry-run'] === true;
    if (!dryRun && !gscAiSearchEnabled()) {
        throw new Error('Set GSC_HISTORY_ENABLED=true and GSC_AI_SEARCH_ENABLED=true to write AI Search data.');
    }
    const now = new Date();
    const start = values.start ?? GSC_AI_START_DATE;
    const end = values.end ?? finalHistoryDate(now);
    historyDates(start, start);
    historyDates(end, end);
    if (start < GSC_AI_START_DATE || end > finalHistoryDate(now) || start > end) {
        throw new Error('Choose dates from May 18, 2026 through the last finalized day (Pacific).');
    }

    const admin = createAdminClient();
    const rows = await connectedGscProperties(admin);
    if (!rows) throw new Error('Could not read Search Console connections');
    let total = 0;
    for (const row of rows) {
        if (values['client-id'] && values['client-id'] !== row.client_id) continue;
        if (typeof row.property !== 'string' || !row.property) continue;
        const scope = { organizationId: row.organization_id, clientId: row.client_id, property: row.property };
        try {
            const auth = await getGoogleAccessToken(scope.clientId, 'gsc', undefined, { readOnly: dryRun });
            if (!auth || auth.creds.site_url !== scope.property) throw new Error('Connection changed');
            const count = await backfillGscAiProperty({
                property: scope.property, token: auth.token, start, end, now,
                writeDay: dryRun ? undefined : gscAiDayWriter(admin, scope),
            });
            console.log(`${scope.property} (${scope.clientId}): ${count} rows`);
            total += count;
        } catch (error) {
            console.error(`${scope.property} (${scope.clientId}): ${isGscQuotaError(error) ? 'quota reached, stopping this run' : 'backfill incomplete'}`);
            process.exitCode = 1;
            if (isGscQuotaError(error)) break;
        }
    }
    console.log(`Total${dryRun ? ' (would write)' : ' (completed properties)'}: ${total} rows`);
}

main().catch(error => {
    console.error(error instanceof Error ? error.message : 'AI Search backfill failed');
    process.exitCode = 1;
});
