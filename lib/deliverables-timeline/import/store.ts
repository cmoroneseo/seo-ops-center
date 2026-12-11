import { createAdminClient } from '@/lib/supabase/admin';
import { readPages } from '../paged-read';
import { IMPORT_CLIENT_ALLOWLIST, SOURCE_GID, SOURCE_SHEET_ID, type ImportClient, type ImportUser, type ImportWriter } from './types';

type Admin = ReturnType<typeof createAdminClient>;

export async function readOrganizationImportData(admin: Admin, organizationId: string) {
    const [clients, memberships, existing, legacy] = await Promise.all([
        readPages<Omit<ImportClient, 'legacy_deliverables'>>((from, to) => admin.from('clients')
            .select('id, organization_id, name, client_slug, launch_date, launch_date_override, blogs_due_per_month')
            .eq('organization_id', organizationId).order('id').range(from, to)),
        readPages<{ user: ImportUser | null }>((from, to) => admin.from('organization_members')
            .select('user:users!organization_members_user_id_fkey(id, full_name)')
            .eq('organization_id', organizationId).order('id').range(from, to).returns<{ user: ImportUser | null }[]>()),
        readPages<{ client_id: string }>((from, to) => admin.from('deliverable_import_batches')
            .select('client_id').eq('organization_id', organizationId).order('client_id').range(from, to)),
        readPages<{ client_id: string }>((from, to) => admin.from('deliverables')
            .select('client_id').eq('organization_id', organizationId).order('id').range(from, to)),
    ]);
    const legacyCount = new Map<string, number>();
    for (const row of legacy) legacyCount.set(row.client_id, (legacyCount.get(row.client_id) ?? 0) + 1);
    return {
        clients: clients.map(client => ({ ...client, legacy_deliverables: legacyCount.get(client.id) ?? 0 })),
        users: memberships.flatMap(member => member.user ? [member.user] : []),
        appliedClientIds: new Set(existing.map(batch => batch.client_id)),
    };
}

export function rpcImportWriter(admin: Admin, organizationId: string, actorId: string): ImportWriter {
    return {
        async applyClient(batch) {
            if (!IMPORT_CLIENT_ALLOWLIST.includes(batch.client.id)) {
                throw new Error(`Client ${batch.client.id} is outside the import allowlist`);
            }
            const events = new Map(batch.events.map(event => [event.importSourceRow, event]));
            const { data, error } = await admin.rpc('apply_deliverable_import', {
                p_organization_id: organizationId, p_client_id: batch.client.id, p_actor_id: actorId,
                p_source_sheet_id: SOURCE_SHEET_ID, p_gid: SOURCE_GID, p_snapshot_sha256: batch.snapshotSha256,
                p_row_count: batch.report.rowsFound, p_launch: batch.report.launch.app,
                p_report: batch.report,
                p_pieces: batch.pieces.map(piece => ({
                    contract_month_start: piece.contractMonthStart, title: piece.title, content_type: piece.contentType,
                    assignee_id: piece.assigneeId, due_on: piece.dueOn, notes: piece.notes, stage: piece.stage,
                    import_source_row: piece.importSourceRow, import_raw: piece.importRaw,
                    occurred_on: events.get(piece.importSourceRow)?.occurredOn ?? null,
                })),
                p_term: batch.term, p_settings: batch.settings,
            });
            if (error) throw new Error(error.message);
            if (typeof data !== 'boolean') throw new Error('Import RPC did not return its commit status');
            return data;
        },
    };
}
