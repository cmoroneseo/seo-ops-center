import { getAuthenticatedActor } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { createNeedsReviewPost } from '@/lib/timesheets/needs-review-route';

export const dynamic = 'force-dynamic';

const review = createNeedsReviewPost({
    authenticate: getAuthenticatedActor,
    async findLog(id) {
        const { data, error } = await createAdminClient().from('time_logs')
            .select('id, organization_id, bot_key_id, status, reviewed_by, voided_at, import_status, basecamp_entry_id')
            .eq('id', id).maybeSingle();
        if (error) throw error;
        if (!data) return null;
        return {
            id: data.id,
            organizationId: data.organization_id,
            botKeyId: data.bot_key_id,
            status: data.status,
            reviewedBy: data.reviewed_by,
            voidedAt: data.voided_at,
            importStatus: data.import_status,
            basecampEntryId: data.basecamp_entry_id,
        };
    },
    async membership(organizationId, userId) {
        const { data, error } = await createAdminClient().from('organization_members')
            .select('role').eq('organization_id', organizationId).eq('user_id', userId).maybeSingle();
        if (error) throw error;
        return data?.role ?? null;
    },
    async save(log, patch) {
        let query = createAdminClient().from('time_logs').update(patch)
            .eq('id', log.id)
            .eq('organization_id', log.organizationId)
            .eq('bot_key_id', log.botKeyId)
            .eq('status', 'needs_review')
            .is('voided_at', null)
            .neq('import_status', 'voided');
        if ('voided_at' in patch) query = query.is('basecamp_entry_id', null);
        const { data, error } = await query.select('id').maybeSingle();
        if (error) throw error;
        return data !== null;
    },
    now: () => new Date(),
});

export async function POST(request: Request, { params }: { params: Promise<{ timeLogId: string }> }) {
    return review(request, (await params).timeLogId);
}
