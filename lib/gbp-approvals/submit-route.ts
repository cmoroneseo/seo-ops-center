import { validCommentAnchor } from '@/lib/approvals-v2/comment-validation';
import { replacementPreview } from '@/lib/approvals-v2/replacement-images';
import { hashToken } from '@/lib/approvals/token';
import { verifyReservedImage } from '@/lib/gbp-approvals/images';
import { uuid } from '@/lib/approvals-v2/list';
import { MAX_GBP_PHOTOS } from '@/lib/gbp-approvals/photos';
import { clientIpHash } from '@/lib/gbp-approvals/live';
import { PUBLIC_REVIEW_HEADERS, publicMessage, publicStatus, submissionHash } from '@/lib/gbp-approvals/public-view';
import { createAdminClient } from '@/lib/supabase/admin';

function json(body: unknown, status = 200) {
    return Response.json(body, { status, headers: PUBLIC_REVIEW_HEADERS });
}

export function createSubmit(dependencies: { createAdminClient: typeof createAdminClient; clientIpHash: typeof clientIpHash }) {
    const { createAdminClient, clientIpHash } = dependencies;
    return async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
        const { token } = await context.params;
        if (!token || token.length < 20) return json({ error: publicMessage('not_found') }, 404);
        let body: Record<string, unknown>;
        try {
            const value = await request.json();
            if (!value || typeof value !== 'object' || Array.isArray(value)) return json({ error: publicMessage('invalid_request') }, 400);
            body = value as Record<string, unknown>;
        } catch {
            return json({ error: publicMessage('invalid_request') }, 400);
        }
        const respondentName = typeof body.respondentName === 'string' ? body.respondentName : '';
        const respondentEmail = typeof body.respondentEmail === 'string' ? body.respondentEmail : null;
        const displayedVersionIds = Array.isArray(body.displayedVersionIds) ? body.displayedVersionIds.filter((id): id is string => typeof id === 'string') : [];
        const decisions = Array.isArray(body.decisions) ? body.decisions : [];
        const answers = Array.isArray(body.answers) ? body.answers : [];
        if ('comments' in body && !Array.isArray(body.comments)) return json({ error: publicMessage('invalid_request') }, 400);
        const rawComments = Array.isArray(body.comments) ? body.comments : [];
        const comments = body.itemType === 'page' ? [...rawComments, ...decisions.flatMap(value => {
            const decision = value as { itemId?: string; versionId?: string; decision?: string; comment?: string };
            return decision?.decision === 'changes_requested' && typeof decision.comment === 'string' && decision.comment.trim() ? [{ itemId: decision.itemId, versionId: decision.versionId, anchorKind: 'page', body: decision.comment }] : [];
        })] : rawComments;

        const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : '';
        const requested = [...new Set([...comments.map(value => value?.suggestedImageReservationId).filter((id): id is string => typeof id === 'string'), ...decisions.flatMap(decision => {
            if (!decision || typeof decision !== 'object') return [];
            const reservationId = (decision as { reservationId?: unknown }).reservationId;
            return typeof reservationId === 'string' ? [reservationId] : [];
        })])];
        if (requested.length > 20) return json({ error: publicMessage('invalid_request') }, 400);
        try {
            const admin = createAdminClient();
            const now = new Date().toISOString();
            const { data: link, error: linkError } = await admin.from('approval_links')
                .select('id, request_id, revoked_at, expires_at').eq('token_hash', hashToken(token)).maybeSingle();
            if (linkError || !link) return json({ error: publicMessage('not_found') }, 404);
            if (link.revoked_at) return json({ error: publicMessage('revoked') }, 410);
            if (link.expires_at <= now) return json({ error: publicMessage('expired') }, 410);
            if (comments.length > 100) return json({ error: publicMessage('invalid_request') }, 400);
            for (const comment of comments) {
                if (body.itemType !== 'page') {
                    if (!comment || typeof comment !== 'object'
                        || Object.keys(comment).some(key => !['itemId', 'versionId', 'anchorKind', 'photoPosition', 'body'].includes(key))
                        || typeof comment.itemId !== 'string' || !uuid.test(comment.itemId)
                        || typeof comment.versionId !== 'string' || !uuid.test(comment.versionId)
                        || comment.anchorKind !== 'page' || typeof comment.body !== 'string'
                        || !comment.body.trim() || [...comment.body].length > 4000) return json({ error: publicMessage('invalid_request') }, 400);
                    const position = comment.photoPosition;
                    if (position != null && (!Number.isInteger(position) || position < 1 || position > MAX_GBP_PHOTOS)) {
                        return json({ error: publicMessage('invalid_request') }, 400);
                    }
                    continue;
                }
                if (!comment || typeof comment !== 'object' || Object.keys(comment).some(key => !['itemId', 'versionId', 'anchorKind', 'pinTarget', 'sectionId', 'blockId', 'targetHash', 'rangeStart', 'rangeEnd', 'quote', 'quotePrefix', 'quoteSuffix', 'body', 'suggestedText', 'suggestedImageReservationId'].includes(key))) return json({ error: publicMessage('invalid_request') }, 400);
                if (comment.suggestedText && comment.anchorKind !== 'highlight') return json({ error: publicMessage('invalid_request') }, 400);
                const { data: item } = await admin.from('approval_items').select('released_version_id').eq('id', comment.itemId).eq('request_id', link.request_id).maybeSingle();
                if (!item || item.released_version_id !== comment.versionId) return json({ error: publicMessage('out_of_scope') }, 400);
                const { data: version } = await admin.from('approval_item_versions').select('payload,outline').eq('id', item.released_version_id).maybeSingle();
                if (!version || !validCommentAnchor(comment, version.payload.body, version.outline)) return json({ error: publicMessage('invalid_request') }, 400);
            }
            const verified: string[] = [];
            for (const reservationId of requested) {
                const { data } = await admin.from('approval_upload_reservations').select('id, object_key, content_type, byte_size, purpose, preview_key').eq('id', reservationId)
                    .eq('request_id', link.request_id).eq('link_id', link.id).in('status', ['reserved', 'attached']).maybeSingle();
                if (!data?.object_key) continue;
                const downloaded = await admin.storage.from('gbp-approval-uploads').download(data.object_key);
                if (downloaded.error || !downloaded.data) continue;
                const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
                if (data.purpose === 'image_replacement') {
                    try { await replacementPreview(bytes, data.content_type, data.byte_size); } catch { continue; }
                    if (!data.preview_key) continue;
                } else if (!await verifyReservedImage(bytes, data.content_type, data.byte_size)) continue;
                verified.push(reservationId);
            }
            if (requested.some(id => !verified.includes(id))) return json({ error: publicMessage('invalid_request') }, 400);
            const payload = {
                idempotencyKey,
                requestHash: submissionHash({ respondentName, respondentEmail, displayedVersionIds, decisions, answers, comments }),
                respondentName,
                respondentEmail,
                displayedVersionIds,
                decisions,
                answers,
                ...(body.itemType === 'page' || comments.length ? { comments } : {}),
                verifiedReservationIds: verified,
            };
            const { data, error } = await admin.rpc(body.itemType === 'page' || body.itemType === 'mockup' ? 'submit_approval' : 'submit_gbp_approval', {
                p_token_hash: hashToken(token),
                p_payload: payload,
                p_ip_hash: clientIpHash(request),
                p_now: new Date().toISOString(),
            });
            if (error || !data) return json({ error: publicMessage('invalid_request') }, 400);
            const result = data as { ok?: boolean; code?: string };
            if (result.ok === false) return json({ error: publicMessage(result.code ?? 'invalid_request'), code: result.code }, publicStatus(result.code ?? 'invalid_request'));
            return json(result);
        } catch {
            return json({ error: publicMessage('invalid_request') }, 400);
        }
    };

}
