import { z } from 'zod';
import { hashToken } from '@/lib/approvals/token';
import { agencyActor } from '@/lib/gbp-approvals/agency-auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { uuid } from './list';
import { mockupPageId, mockupPayloadSchema } from './mockup';
import { placeholderPages, recordMockupPlaceholders } from './mockup-placeholders';
import { canWriteApproval } from './permissions';
import { json, sqlStatus, staffContext } from './staff';

export interface PublicMockupQuestion {
  id: string;
  prompt: string;
  mockupPageId: string | null;
  answer: { kind: 'answer' | 'remove'; body: string | null } | null;
}

const id = z.string().regex(uuid);
const prompt = z.string().trim().min(1).max(500);
const curateBody = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['include', 'dismiss', 'address', 'reopen', 'clear']), questionId: id }).strict(),
  z.object({ action: z.literal('edit'), questionId: id, prompt }).strict(),
  z.object({
    action: z.literal('add'),
    prompt,
    mockupPageId: z.string().regex(mockupPageId).nullable().optional(),
  }).strict(),
  z.object({ action: z.literal('scan') }).strict(),
]);
const answerBody = z.object({
  questionId: id,
  kind: z.enum(['answer', 'remove', 'clear']),
  body: z.string().max(2000).optional(),
}).strict();

const messages: Record<string, string> = {
  forbidden: 'You do not have permission to change these questions.',
  not_found: 'That question could not be found.',
  archived: 'This mockup is archived.',
  finalized: 'This review is already finished.',
  no_answer: 'There is no client answer to mark yet.',
  limit: 'This packet already has as many questions as it can hold.',
  invalid_request: 'Check the question and try again.',
  expired: 'This link has expired.',
  revoked: 'This link is no longer available.',
  rate_limited: 'Too many answers. Please try again shortly.',
};

function statusFor(code?: string) {
  if (code === 'finalized' || code === 'no_answer' || code === 'archived') return 409;
  if (code === 'limit' || code === 'rate_limited') return code === 'rate_limited' ? 429 : 400;
  return sqlStatus(code);
}

export function clientQuestionsFromRpc(value: unknown): PublicMockupQuestion[] {
  const rows = value && typeof value === 'object' && Array.isArray((value as { questions?: unknown }).questions)
    ? (value as { questions: unknown[] }).questions
    : [];
  return rows.flatMap(row => {
    if (!row || typeof row !== 'object') return [];
    const item = row as Record<string, unknown>;
    if (typeof item.id !== 'string' || !uuid.test(item.id) || typeof item.prompt !== 'string' || !item.prompt.trim()) return [];
    const page = typeof item.mockupPageId === 'string' && mockupPageId.test(item.mockupPageId) ? item.mockupPageId : null;
    const kind = item.answerKind === 'answer' || item.answerKind === 'remove' ? item.answerKind : null;
    return [{
      id: item.id,
      prompt: item.prompt.trim(),
      mockupPageId: page,
      answer: kind ? { kind, body: kind === 'answer' && typeof item.answerBody === 'string' ? item.answerBody : null } : null,
    }];
  });
}

export interface MockupStaffQuestion {
  id: string;
  mockupPageId: string | null;
  placeholder: string | null;
  context: string | null;
  prompt: string;
  visibility: 'client' | 'dismissed';
  source: 'detected' | 'custom';
  addressedAt: string | null;
  position: number;
  answer: { kind: 'answer' | 'remove'; body: string | null } | null;
}

export async function loadStaffMockupQuestions(admin: ReturnType<typeof createAdminClient>, requestId: string) {
  const questions = await admin.from('mockup_client_questions')
    .select('id,mockup_page_id,placeholder,context,prompt,visibility,source,addressed_at,position')
    .eq('request_id', requestId)
    .order('position');
  if (questions.error) return { questions: [] as MockupStaffQuestion[], unavailable: true };
  const answers = await admin.from('mockup_client_question_answers')
    .select('question_id,kind,body')
    .eq('request_id', requestId);
  if (answers.error) return { questions: [] as MockupStaffQuestion[], unavailable: true };
  const byId = new Map((answers.data ?? []).map(row => [row.question_id, row]));
  return {
    unavailable: false,
    questions: (questions.data ?? []).map(row => {
      const answer = byId.get(row.id);
      return {
        id: row.id,
        mockupPageId: row.mockup_page_id,
        placeholder: row.placeholder,
        context: row.context,
        prompt: row.prompt,
        visibility: row.visibility === 'dismissed' ? 'dismissed' as const : 'client' as const,
        source: row.source === 'custom' ? 'custom' as const : 'detected' as const,
        addressedAt: row.addressed_at,
        position: row.position,
        answer: answer?.kind === 'answer' || answer?.kind === 'remove'
          ? { kind: answer.kind, body: answer.body }
          : null,
      };
    }),
  };
}

const dependencies = { agencyActor, createAdminClient };
type Admin = ReturnType<typeof createAdminClient>;

function publicMessage(code: string | undefined, fallback: string) {
  if (code === 'finalized') return messages.finalized;
  if (code === 'expired') return messages.expired;
  if (code === 'revoked') return messages.revoked;
  if (code === 'rate_limited') return messages.rate_limited;
  return fallback;
}

/** Drop the saved answer. The question stays. Token checks stay on the existing list and review reads. */
async function clearPublicAnswer(admin: Admin, token: string, questionId: string) {
  const fail = (status: number, message: string) => json({ error: message }, status);
  const nowIso = new Date().toISOString();
  const tokenHash = hashToken(token);
  const listed = await admin.rpc('list_mockup_client_questions', { p_token_hash: tokenHash, p_now: nowIso });
  const list = listed.data as { ok?: boolean; code?: string } | null;
  if (listed.error || !list || list.ok === false) {
    const code = list?.code ?? 'not_found';
    return fail(listed.error ? 503 : statusFor(code), publicMessage(code, 'That question is not on this review.'));
  }
  if (!clientQuestionsFromRpc(listed.data).some(question => question.id === questionId)) {
    return fail(404, 'That question is not on this review.');
  }
  const view = await admin.rpc('get_approval_by_token', { p_token_hash: tokenHash, p_now: nowIso });
  const review = view.data as { ok?: boolean; code?: string; state?: string; items?: { status?: string }[] } | null;
  if (view.error || !review || review.ok === false || review.state !== 'active') {
    const code = review?.code ?? (review?.state === 'expired' ? 'expired' : review?.state === 'revoked' ? 'revoked' : 'not_found');
    return fail(view.error ? 503 : statusFor(code), publicMessage(code, 'That question is not on this review.'));
  }
  if (review.items?.[0]?.status === 'approved') return fail(409, messages.finalized);
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const hits = await admin.from('approval_public_hits')
    .select('token_hash', { count: 'exact', head: true })
    .eq('token_hash', tokenHash)
    .eq('action', 'question')
    .gt('created_at', since);
  if (hits.error) return fail(503, 'That answer could not be cleared.');
  if ((hits.count ?? 0) >= 60) return fail(429, messages.rate_limited);
  const link = await admin.from('approval_links').select('request_id').eq('token_hash', tokenHash).maybeSingle();
  const requestId = link.data?.request_id;
  if (link.error || typeof requestId !== 'string') return fail(404, 'That question is not on this review.');
  const stamped = await admin.from('approval_public_hits').insert({
    token_hash: tokenHash, action: 'question', created_at: nowIso,
  });
  if (stamped.error) return fail(503, 'That answer could not be cleared.');
  const removed = await admin.from('mockup_client_question_answers')
    .delete()
    .eq('question_id', questionId)
    .eq('request_id', requestId);
  if (removed.error) return fail(503, 'That answer could not be cleared.');
  const reopened = await admin.from('mockup_client_questions')
    .update({ addressed_at: null, addressed_by: null, updated_at: nowIso })
    .eq('id', questionId)
    .eq('request_id', requestId);
  if (reopened.error) return fail(503, 'That answer could not be cleared.');
  return json({ ok: true, kind: 'clear', body: null });
}

async function clearStaffAnswer(admin: Admin, requestId: string, questionId: string) {
  const row = await admin.from('mockup_client_questions')
    .select('id')
    .eq('id', questionId)
    .eq('request_id', requestId)
    .maybeSingle();
  if (row.error) return json({ error: 'That answer could not be cleared.' }, 503);
  if (!row.data) return json({ error: messages.not_found }, 404);
  const removed = await admin.from('mockup_client_question_answers')
    .delete()
    .eq('question_id', questionId)
    .eq('request_id', requestId);
  if (removed.error) return json({ error: 'That answer could not be cleared.' }, 503);
  const reopened = await admin.from('mockup_client_questions')
    .update({ addressed_at: null, addressed_by: null, updated_at: new Date().toISOString() })
    .eq('id', questionId)
    .eq('request_id', requestId);
  if (reopened.error) return json({ error: 'That answer could not be cleared.' }, 503);
  return json({ ok: true });
}

async function scanStaffPages(admin: Admin, actor: string, requestId: string) {
  const item = await admin.from('approval_items')
    .select('current_version_id')
    .eq('request_id', requestId)
    .eq('item_type', 'mockup')
    .maybeSingle();
  if (item.error || !item.data?.current_version_id) return json({ error: 'Pages could not be scanned.' }, item.error ? 503 : 404);
  const version = await admin.from('approval_item_versions')
    .select('payload')
    .eq('id', item.data.current_version_id)
    .maybeSingle();
  const payload = mockupPayloadSchema.safeParse(version.data?.payload);
  if (version.error || !payload.success) return json({ error: 'Pages could not be scanned.' }, version.error ? 503 : 400);
  const saved = await recordMockupPlaceholders(admin, actor, requestId, placeholderPages(payload.data));
  const result = saved && typeof saved === 'object' ? saved as { ok?: boolean; inserted?: number } : null;
  if (!result || result.ok === false) return json({ error: 'Pages could not be scanned.' }, 503);
  return json({ ok: true, inserted: Number(result.inserted ?? 0) });
}

export function createMockupQuestionCuration(deps = dependencies) {
  return async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
    const ctx = await staffContext(request, deps);
    if (!ctx) return json({ error: 'Unauthorized' }, 401);
    if (ctx.unavailable) return json({ error: 'Memberships unavailable.' }, 503);
    const { id: requestId } = await context.params;
    if (!uuid.test(requestId)) return json({ error: 'Invalid request ID.' }, 400);
    const parsed = curateBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: messages.invalid_request }, 400);
    const orgs = ctx.members.filter(member => canWriteApproval(member.role)).map(member => member.organization_id);
    if (!orgs.length) return json({ error: messages.forbidden }, 403);
    const match = await ctx.admin.from('approval_requests')
      .select('id,organization_id,item_type,archived_at')
      .eq('id', requestId).in('organization_id', orgs).maybeSingle();
    if (match.error || !match.data || match.data.item_type !== 'mockup') return json({ error: 'Mockup not found.' }, 404);
    if (match.data.archived_at) return json({ error: messages.archived }, 409);
    const input = parsed.data;
    if (input.action === 'clear') return clearStaffAnswer(ctx.admin, requestId, input.questionId);
    if (input.action === 'scan') return scanStaffPages(ctx.admin, ctx.actor, requestId);
    const saved = await ctx.admin.rpc('curate_mockup_question', {
      p_actor: ctx.actor,
      p_request_id: requestId,
      p_action: input.action,
      p_question_id: 'questionId' in input ? input.questionId : null,
      p_prompt: 'prompt' in input ? input.prompt : null,
      p_page_id: input.action === 'add' ? input.mockupPageId ?? null : null,
      p_now: new Date().toISOString(),
    });
    const value = saved.data as { ok?: boolean; code?: string; questionId?: string } | null;
    if (saved.error || !value || value.ok === false) {
      const code = value?.code ?? 'invalid_request';
      return json({ error: messages[code] ?? 'That question could not be saved.', code }, saved.error ? 503 : statusFor(code));
    }
    return json({ ok: true, questionId: value.questionId });
  };
}

export function createPublicMockupQuestions(deps = dependencies) {
  return async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
    const { token } = await context.params;
    const fail = (status: number, message: string) => json({ error: message }, status);
    if (token.length < 20 || token.length > 500) return fail(404, 'This review link is no longer available.');
    const parsed = answerBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return fail(400, 'Enter an answer, or say this is not needed.');
    if (parsed.data.kind === 'answer' && !parsed.data.body?.trim()) return fail(400, 'Enter an answer, or say this is not needed.');
    try {
      const admin = deps.createAdminClient();
      if (parsed.data.kind === 'clear') return clearPublicAnswer(admin, token, parsed.data.questionId);
      const saved = await admin.rpc('answer_mockup_client_question', {
        p_token_hash: hashToken(token),
        p_question_id: parsed.data.questionId,
        p_kind: parsed.data.kind,
        p_body: parsed.data.kind === 'answer' ? parsed.data.body?.trim() ?? null : null,
        p_now: new Date().toISOString(),
      });
      const value = saved.data as { ok?: boolean; code?: string; kind?: string; body?: string | null } | null;
      if (saved.error || !value || value.ok === false) {
        const code = value?.code ?? 'not_found';
        const message = code === 'finalized' ? messages.finalized
          : code === 'expired' ? messages.expired
            : code === 'revoked' ? messages.revoked
              : code === 'rate_limited' ? messages.rate_limited
                : code === 'invalid_request' ? 'Enter an answer, or say this is not needed.'
                  : 'That question is not on this review.';
        return fail(saved.error ? 503 : statusFor(code), message);
      }
      return json({ ok: true, kind: value.kind, body: value.body ?? null });
    } catch {
      return fail(404, 'This review link is no longer available.');
    }
  };
}

export async function loadPublicMockupQuestions(admin: ReturnType<typeof createAdminClient>, token: string) {
  const listed = await admin.rpc('list_mockup_client_questions', {
    p_token_hash: hashToken(token),
    p_now: new Date().toISOString(),
  });
  const value = listed.data as { ok?: boolean; questions?: unknown } | null;
  if (listed.error || !value || value.ok === false) return [];
  return clientQuestionsFromRpc(value);
}
