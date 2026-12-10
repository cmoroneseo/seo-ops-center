// Dry-run by default. Do not run on prod without Carlos's approval.
import { parseArgs } from 'node:util';
import { planClientKeywordBackfill } from '../../lib/guided-setup/backfill-client-keywords';
import { createAdminClient } from '../../lib/supabase/admin';

const USAGE = 'Usage: node --import tsx scripts/guided-setup/backfill-client-keywords.ts [--client <uuid>] [--apply]';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 500;
const WRITE_BATCH_SIZE = 250;

async function readPages<T>(
    table: string,
    load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
): Promise<T[]> {
    const rows: T[] = [];
    while (true) {
        const { data, error } = await load(rows.length, rows.length + PAGE_SIZE - 1);
        if (error || !data) throw new Error(`Unable to read ${table} (${error?.code || 'no data'})`);
        if (data.length === 0) return rows;
        rows.push(...data);
    }
}

async function main() {
    const { values: { client, apply, help } } = parseArgs({
        options: {
            client: { type: 'string' },
            apply: { type: 'boolean' },
            help: { type: 'boolean', short: 'h' },
        },
    });
    if (help) {
        console.log(USAGE);
        return;
    }
    if (client !== undefined && !UUID.test(client)) throw new Error('--client must be a UUID');

    const admin = createAdminClient();
    const clientsQuery = admin.from('clients').select('id, organization_id, custom_fields').order('id');
    const mapsQuery = admin.from('topical_maps').select('client_id, organization_id, seed_input').order('id');
    const keywordsQuery = admin.from('client_keywords').select('client_id, organization_id, normalized_key').order('id');
    if (client) {
        clientsQuery.eq('id', client);
        mapsQuery.eq('client_id', client);
        keywordsQuery.eq('client_id', client);
    }

    const [clients, maps, keywords] = await Promise.all([
        readPages('clients', (from, to) => clientsQuery.range(from, to)),
        readPages('topical_maps', (from, to) => mapsQuery.range(from, to)),
        readPages('client_keywords', (from, to) => keywordsQuery.range(from, to)),
    ]);
    const inputs = new Map(clients.map(row => [row.id, {
        clientId: row.id,
        organizationId: row.organization_id,
        profileKeywords: row.custom_fields?.topical_map_profile?.keywords as unknown,
        mapKeywords: [] as unknown[],
        existingKeys: [] as string[],
    }]));
    for (const row of maps) {
        const input = inputs.get(row.client_id);
        if (input && input.organizationId === row.organization_id) input.mapKeywords.push(row.seed_input?.keywords);
    }
    for (const row of keywords) {
        const input = inputs.get(row.client_id);
        if (input && input.organizationId === row.organization_id) input.existingKeys.push(row.normalized_key);
    }
    const plan = planClientKeywordBackfill([...inputs.values()]);
    if (!apply) {
        console.log(JSON.stringify({ mode: 'dry-run', count: plan.length, rows: plan }, null, 2));
        return;
    }

    let inserted = 0;
    for (let offset = 0; offset < plan.length; offset += WRITE_BATCH_SIZE) {
        const rows = plan.slice(offset, offset + WRITE_BATCH_SIZE).map(row => ({
            client_id: row.clientId,
            organization_id: row.organizationId,
            keyword: row.keyword,
            source: row.source,
        }));
        const { count, error } = await admin.from('client_keywords').upsert(rows, {
            onConflict: 'client_id,normalized_key', ignoreDuplicates: true, count: 'exact',
        });
        if (error) throw new Error(`Backfill failed after ${inserted} inserts (${error.code || 'write failed'})`);
        inserted += count ?? 0;
    }
    console.log(JSON.stringify({ mode: 'apply', planned: plan.length, inserted }, null, 2));
}

main().catch(error => {
    console.error(error instanceof Error ? error.message : 'Unable to backfill client keywords');
    process.exitCode = 1;
});
