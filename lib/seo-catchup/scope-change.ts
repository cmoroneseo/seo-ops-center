import { isUuid } from '@/lib/reports/access';
import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { getTodayPT, isBackdatedEffectiveDate, isValidHttpUrl, isValidIsoDate } from './dates';
import { isSeoCatchupEnabledForClient } from './feature-flag';

type Staff = Extract<Awaited<ReturnType<typeof requireClientOrgMember>>, { ok: true }>;
type Fields = Record<string, unknown>;

function failure(error: string, status = 400) {
    return Response.json({ error }, { status });
}

function isObject(value: unknown): value is Fields {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

interface ScopeChange {
    staff: Staff;
    entryId: string | null;
    effectiveDate: string | null;
    metadata: Fields;
    reason: string | null;
    edit: Fields | null;
}

async function writeChange({ staff, entryId, effectiveDate, metadata, reason, edit }: ScopeChange) {
    const admin = createAdminClient();
    const { organizationId, clientId, userId, actorName } = staff;
    if (!effectiveDate) {
        // Legacy amendments (including notes and blog-only edits) have no SEO row to link.
        const { data, error } = await admin.from('client_activity_log').insert({
            organization_id: organizationId, client_id: clientId, actor_id: userId,
            actor_name: actorName, event_type: 'retainer.amended', metadata,
        }).select('id').single();
        if (error || !data) return failure('Could not record the amendment.', 500);
        return Response.json({ ok: true, activityLogId: data.id, changeLogId: null, effectiveDate: null, approvalUrl: null });
    }

    // The RPC checks the previous date under a row lock, including when a member
    // tries to move a backdated change to today. The audit and edit commit together.
    const { data, error } = await admin.rpc('record_scope_change', {
        p_org: organizationId, p_client: clientId, p_actor: userId, p_actor_name: actorName,
        p_entry: entryId, p_date: effectiveDate, p_metadata: metadata, p_reason: reason, p_edit: edit,
    });
    if (error) {
        if (error.code === '42501') return failure(error.message, 403);
        if (error.code === 'PT404') return failure(error.message, 404);
        if (error.code === 'PT409') return failure(error.message, 409);
        if (error.code === '22023') return failure(error.message);
        return failure('Could not save the scope change. Please try again.', 500);
    }
    return Response.json({ ok: true, ...data });
}

const dependencies = {
    authorize: requireClientOrgMember,
    enabled: isSeoCatchupEnabledForClient,
    today: getTodayPT,
    write: writeChange,
};

export async function handleScopeChange(
    request: Request, clientId: string, correctionId?: string, deps = dependencies,
): Promise<Response> {
    if (!isUuid(clientId)) return failure('Invalid client ID.');
    const staff = await deps.authorize(clientId);
    if (!staff.ok) return failure(staff.error, staff.status);
    if (!['owner', 'admin', 'member'].includes(staff.role)) return failure('Only staff can change client scope.', 403);

    const body: unknown = await request.json().catch(() => null);
    if (!isObject(body)) return failure('Expected a JSON object.');
    if (body.organizationId !== undefined && body.organizationId !== staff.organizationId) {
        return failure('Client does not belong to this organization.', 403);
    }
    const correcting = correctionId !== undefined;
    const entryId = correctionId ?? body.changeLogId ?? null;
    const enabled = deps.enabled(clientId);
    const scopeFields = correcting || entryId !== null || 'effectiveDate' in body || 'approvalUrl' in body || 'edit' in body;
    if (!enabled && scopeFields) return failure('Scope change history is disabled for this client.', 403);
    if (entryId !== null && !isUuid(entryId)) return failure('Invalid change log ID.');

    const metadata: Fields = {};
    let reason = null;
    let edit = null;
    if (correcting) {
        if (typeof body.reason !== 'string' || !body.reason.trim()) return failure('Enter a reason for this correction.');
        reason = body.reason.trim();
    } else {
        for (const key of ['oldSeoHours', 'newSeoHours', 'oldBlogsPerMonth', 'newBlogsPerMonth']) {
            const value = body[key];
            if (value === undefined) continue;
            if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return failure('Invalid hours or blog count.');
            metadata[key] = value;
        }
        if (body.note != null && typeof body.note !== 'string') return failure('Invalid amendment note.');
        metadata.note = body.note ?? null;
        if ('edit' in body) {
            const value = body.edit;
            if (entryId || !isObject(value) || typeof value.name !== 'string' || !value.name.trim()
                || typeof value.status !== 'string' || !['active', 'paused', 'inactive', 'onboarding'].includes(value.status)
                || (value.launch_date != null && !isValidIsoDate(value.launch_date))
                || (value.domain != null && typeof value.domain !== 'string')
                || (value.logo_url != null && typeof value.logo_url !== 'string')
                || typeof body.oldSeoHours !== 'number' || body.oldSeoHours === body.newSeoHours
                || !Number.isInteger(body.newBlogsPerMonth)) return failure('Invalid client edit.');
            edit = value;
        }
        if (!scopeFields && (!enabled || body.newSeoHours === body.oldSeoHours)) {
            return deps.write({ staff, entryId: null, effectiveDate: null, metadata, reason, edit });
        }
        if (!entryId && body.newSeoHours === undefined) return failure('Provide new SEO hours or a change log ID.');
    }

    const today = deps.today();
    const date = !correcting && body.effectiveDate === undefined ? today : body.effectiveDate;
    if (!isValidIsoDate(date)) return failure('Enter a valid effective date (YYYY-MM-DD).');
    if (date > today) return failure('Choose today or an earlier effective date. Future changes are not supported yet.');
    if (isBackdatedEffectiveDate(date, today) && staff.role !== 'owner') {
        return failure('Only an organization owner can backdate a scope change.', 403);
    }
    if ('approvalUrl' in body) {
        const url = body.approvalUrl;
        if (url !== null && typeof url !== 'string') return failure('Enter a valid HTTP or HTTPS approval link.');
        const trimmed = url?.trim() || null;
        if (trimmed && !isValidHttpUrl(trimmed)) return failure('Enter a valid HTTP or HTTPS approval link.');
        metadata.approvalUrl = trimmed;
    }
    return deps.write({ staff, entryId, effectiveDate: date, metadata, reason, edit });
}
