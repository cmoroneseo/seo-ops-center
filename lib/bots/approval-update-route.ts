import { botApprovalUnauthorized } from '@/lib/bots/approvals';
import { isApprovalUpdateUuid, parseBotApprovalUpdate } from '@/lib/bots/approval-update';
import { hashBotKey, resolveBotActorLookup } from '@/lib/bots/keys';
import { bearerToken } from '@/lib/bots/scope';
import { botCan } from '@/lib/bots/task-create';
import { createAdminClient } from '@/lib/supabase/admin';

function json(body: unknown, status: number) {
    return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function error(code: string, message: string, status: number, details = {}) {
    return json({ error: message, code, ...details }, status);
}

function unavailable() {
    return error('unavailable', 'The approval update could not be saved.', 503);
}

export function createBotApprovalUpdateRoute(dependencies = { createAdminClient, resolveBotActorLookup }) {
    return async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
        const authorization = request.headers.get('authorization');
        const unauthorized = botApprovalUnauthorized(authorization);
        if (unauthorized) return error(unauthorized.code, unauthorized.error, unauthorized.status);
        const token = bearerToken(authorization);
        if (!token) return error('missing_api_key', 'Missing API key.', 401);

        const { id } = await params;
        if (!isApprovalUpdateUuid(id)) return error('invalid_request', 'The approval request ID must be a UUID.', 400);

        let payload: unknown;
        try {
            payload = await request.json();
        } catch {
            return error('invalid_json', 'Request body must be JSON.', 400);
        }
        const parsed = parseBotApprovalUpdate(payload);
        if (!parsed.ok) return error(parsed.code, parsed.error, parsed.status);

        const admin = dependencies.createAdminClient();
        const key = await admin.from('bot_api_keys').select('id, organization_id, name, revoked_at')
            .eq('key_hash', hashBotKey(token)).maybeSingle();
        if (key.error || !key.data || key.data.revoked_at) return error('invalid_api_key', 'Invalid API key.', 401);
        if (!botCan(key.data.name, 'approvals:update')) {
            return error('forbidden', 'This key cannot update approvals.', 403);
        }

        let lookup: ReturnType<typeof resolveBotActorLookup>;
        try {
            lookup = dependencies.resolveBotActorLookup();
        } catch {
            return error('actor_not_found', 'The approval could not be attributed.', 409);
        }
        const actor = await admin.from('users').select('id').eq(lookup.kind, lookup.value).maybeSingle();
        if (actor.error || !actor.data) return error('actor_not_found', 'The approval could not be attributed.', 409);

        const { approval, items } = parsed.command;
        try {
            const updated = await admin.rpc('bot_update_approval_items', {
                p_organization_id: key.data.organization_id,
                p_request_id: id,
                p_actor_id: actor.data.id,
                p_bot_key_id: key.data.id,
                p_approval: approval,
                p_items: items,
            });
            if (updated.error || !updated.data) return unavailable();
            const result = updated.data as {
                ok?: boolean;
                code?: string;
                itemId?: string;
                position?: number;
                expected?: number | null;
                actual?: number;
            };
            if (result.ok === true) return json(result, 200);
            switch (result.code) {
                case 'not_found':
                    return error(result.code, 'Approval request not found.', 404);
                case 'item_not_found':
                    return error(result.code, 'Approval item not found.', 404, { itemId: result.itemId, position: result.position });
                case 'version_mismatch':
                    return error(result.code, 'The approval item has a different version.', 409, { expected: result.expected, actual: result.actual });
                case 'invalid_request':
                    return error(result.code, 'Invalid approval update.', 400);
                default:
                    return unavailable();
            }
        } catch {
            return unavailable();
        }
    };
}
