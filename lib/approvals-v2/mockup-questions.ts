import { z } from 'zod';
import { hashToken } from '@/lib/approvals/token';
import { agencyActor } from '@/lib/gbp-approvals/agency-auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { mockupCommentAnchor, mockupCommentRow } from './mockup-comment-anchors';
import { uuid } from './list';
import { isMockupKey, mockupBucket, mockupPageHtml, mockupPageId, mockupPayloadSchema, validMockupHtmlDownload } from './mockup';
import { canWriteApproval } from './permissions';
import { json, sqlStatus, staffContext } from './staff';

export interface PublicMockupQuestion {
  id: string;
  prompt: string;
  mockupPageId: string | null;
  answer: { kind: 'answer' | 'remove'; body: string | null } | null;
  addressed?: boolean;
}

export interface MockupQuestionReply {
  id: string;
  role: 'client' | 'staff';
  body: string;
  at: string;
}

/** Shape the mockup viewer renders. A saved answer stays the first client message. */
export interface ViewerMockupQuestion extends PublicMockupQuestion {
  blank: string | null;
  anchorKind: 'highlight' | 'pin' | null;
  quote: string | null;
  rangeStart: number | null;
  rangeEnd: number | null;
  quotePrefix: string | null;
  quoteSuffix: string | null;
  pinViewport: 'desktop' | 'mobile' | null;
  pinX: number | null;
  pinY: number | null;
  pinSelector: string | null;
  addressed: boolean;
  visibility: 'client' | 'dismissed';
  replies: MockupQuestionReply[];
}

const id = z.string().regex(uuid);
export const mockupQuestionPrompt = z.string().trim().min(1).max(500);
const prompt = mockupQuestionPrompt;
const curateBody = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['include', 'dismiss', 'address', 'reopen', 'remove', 'clear']), questionId: id }).strict(),
  z.object({ action: z.literal('edit'), questionId: id, prompt }).strict(),
  z.object({
    action: z.literal('add'),
    prompt,
    mockupPageId: z.string().regex(mockupPageId).nullable().optional(),
  }).strict(),
  z.object({
    action: z.literal('place'),
    prompt,
    mockupPageId: z.string().regex(mockupPageId).nullable().optional(),
    anchor: mockupCommentAnchor.optional(),
  }).strict(),
  z.object({
    action: z.literal('reply'),
    questionId: id,
    body: z.string().trim().min(1).max(2000),
  }).strict(),
]);
const answerBody = z.object({
  questionId: id,
  kind: z.enum(['answer', 'remove', 'clear', 'reply']),
  body: z.string().max(2000).optional(),
}).strict();
const patchBody = z.object({ questionId: id, prompt }).strict();

/** Trim and validate a posted question. Empty or over-long wording is rejected. */
export function normalizeMockupQuestionPrompt(value: unknown) {
  const parsed = mockupQuestionPrompt.safeParse(value);
  return parsed.success ? parsed.data : null;
}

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
      addressed: item.addressed === true,
    }];
  });
}

const blankPattern = /^\[[^\[\]]{1,160}\]$/;

function finite(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function repliesFrom(value: unknown): MockupQuestionReply[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(row => {
    if (!row || typeof row !== 'object') return [];
    const item = row as Record<string, unknown>;
    if (typeof item.id !== 'string' || !uuid.test(item.id)) return [];
    if (item.role !== 'client' && item.role !== 'staff') return [];
    if (typeof item.body !== 'string' || !item.body.trim() || item.body.length > 2000) return [];
    return [{ id: item.id, role: item.role, body: item.body.trim(), at: typeof item.at === 'string' ? item.at : '' }];
  });
}

/** Rich questions for the viewer. Staff-only fields such as context are left out. */
export function viewerQuestionsFromRpc(value: unknown): ViewerMockupQuestion[] {
  const rows = value && typeof value === 'object' && Array.isArray((value as { questions?: unknown }).questions)
    ? (value as { questions: unknown[] }).questions
    : [];
  return rows.flatMap(row => {
    const base = clientQuestionsFromRpc({ questions: [row] })[0];
    if (!base || !row || typeof row !== 'object') return [];
    const item = row as Record<string, unknown>;
    const anchorKind = item.anchorKind === 'highlight' || item.anchorKind === 'pin' ? item.anchorKind : null;
    return [{
      ...base,
      blank: typeof item.blank === 'string' && blankPattern.test(item.blank) ? item.blank : null,
      anchorKind,
      quote: anchorKind === 'highlight' && typeof item.quote === 'string' ? item.quote.slice(0, 1000) : null,
      rangeStart: finite(item.rangeStart),
      rangeEnd: finite(item.rangeEnd),
      quotePrefix: typeof item.quotePrefix === 'string' ? item.quotePrefix.slice(0, 80) : null,
      quoteSuffix: typeof item.quoteSuffix === 'string' ? item.quoteSuffix.slice(0, 80) : null,
      pinViewport: item.pinViewport === 'desktop' || item.pinViewport === 'mobile' ? item.pinViewport : null,
      pinX: finite(item.pinX),
      pinY: finite(item.pinY),
      pinSelector: typeof item.pinSelector === 'string' ? item.pinSelector.slice(0, 240) : null,
      addressed: item.addressed === true,
      visibility: 'client' as const,
      replies: repliesFrom(item.replies),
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
  anchorKind?: 'highlight' | 'pin' | null;
  quote?: string | null;
  rangeStart?: number | null;
  rangeEnd?: number | null;
  quotePrefix?: string | null;
  quoteSuffix?: string | null;
  pinViewport?: 'desktop' | 'mobile' | null;
  pinX?: number | null;
  pinY?: number | null;
  pinSelector?: string | null;
  replies?: MockupQuestionReply[];
}

export function staffQuestionForViewer(question: MockupStaffQuestion): ViewerMockupQuestion {
  return {
    id: question.id,
    prompt: question.prompt,
    mockupPageId: question.mockupPageId,
    answer: question.answer,
    blank: question.placeholder && blankPattern.test(question.placeholder) ? question.placeholder : null,
    anchorKind: question.anchorKind ?? null,
    quote: question.quote ?? null,
    rangeStart: question.rangeStart ?? null,
    rangeEnd: question.rangeEnd ?? null,
    quotePrefix: question.quotePrefix ?? null,
    quoteSuffix: question.quoteSuffix ?? null,
    pinViewport: question.pinViewport ?? null,
    pinX: question.pinX ?? null,
    pinY: question.pinY ?? null,
    pinSelector: question.pinSelector ?? null,
    addressed: !!question.addressedAt,
    visibility: question.visibility,
    replies: question.replies ?? [],
  };
}

export async function loadStaffMockupQuestions(admin: ReturnType<typeof createAdminClient>, requestId: string) {
  const questions = await admin.from('mockup_client_questions')
    .select('id,mockup_page_id,placeholder,context,prompt,visibility,source,addressed_at,position,anchor_kind,anchor_quote,anchor_start,anchor_end,anchor_prefix,anchor_suffix,pin_viewport,pin_x_pct,pin_y_pct,pin_selector')
    .eq('request_id', requestId)
    .order('position');
  if (questions.error) return { questions: [] as MockupStaffQuestion[], unavailable: true };
  const answers = await admin.from('mockup_client_question_answers')
    .select('question_id,kind,body')
    .eq('request_id', requestId);
  if (answers.error) return { questions: [] as MockupStaffQuestion[], unavailable: true };
  const replies = await admin.from('mockup_client_question_replies')
    .select('id,question_id,author_role,body,created_at')
    .eq('request_id', requestId)
    .order('created_at');
  if (replies.error) return { questions: [] as MockupStaffQuestion[], unavailable: true };
  const byId = new Map((answers.data ?? []).map(row => [row.question_id, row]));
  const repliesByQuestion = new Map<string, MockupQuestionReply[]>();
  for (const reply of replies.data ?? []) {
    if (reply.author_role !== 'client' && reply.author_role !== 'staff') continue;
    const list = repliesByQuestion.get(reply.question_id) ?? [];
    list.push({ id: reply.id, role: reply.author_role, body: reply.body, at: reply.created_at });
    repliesByQuestion.set(reply.question_id, list);
  }
  return {
    unavailable: false,
    questions: (questions.data ?? []).map(row => {
      const answer = byId.get(row.id);
      const anchorKind = row.anchor_kind === 'highlight' || row.anchor_kind === 'pin' ? row.anchor_kind : null;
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
        anchorKind,
        quote: anchorKind === 'highlight' ? row.anchor_quote : null,
        rangeStart: finite(row.anchor_start),
        rangeEnd: finite(row.anchor_end),
        quotePrefix: row.anchor_prefix,
        quoteSuffix: row.anchor_suffix,
        pinViewport: row.pin_viewport === 'desktop' || row.pin_viewport === 'mobile' ? row.pin_viewport : null,
        pinX: finite(row.pin_x_pct),
        pinY: finite(row.pin_y_pct),
        pinSelector: row.pin_selector,
        replies: repliesByQuestion.get(row.id) ?? [],
      };
    }),
  };
}

const dependencies = { agencyActor, createAdminClient };

class QuestionInputError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function currentPageSource(admin: ReturnType<typeof createAdminClient>, requestId: string, pageId: string) {
  const item = await admin.from('approval_items')
    .select('current_version_id,organization_id')
    .eq('request_id', requestId).eq('item_type', 'mockup').maybeSingle();
  if (item.error || !item.data?.current_version_id || !item.data.organization_id) return null;
  const version = await admin.from('approval_item_versions')
    .select('payload').eq('id', item.data.current_version_id).eq('request_id', requestId).maybeSingle();
  const payload = mockupPayloadSchema.safeParse(version.data?.payload);
  if (version.error || !payload.success) return null;
  const page = mockupPageHtml(payload.data, pageId);
  if (!page || !isMockupKey(page.htmlKey, item.data.organization_id, 'html')) return null;
  const download = await admin.storage.from(mockupBucket).download(page.htmlKey);
  if (download.error || !validMockupHtmlDownload(download.data)) return null;
  return download.data.text();
}

async function staffAnswerQuestion(
  admin: ReturnType<typeof createAdminClient>,
  requestId: string,
  organizationId: string,
  questionId: string,
  kind: 'remove' | 'clear',
  now: string,
) {
  const question = await admin.from('mockup_client_questions')
    .select('id,organization_id,request_id,visibility')
    .eq('id', questionId).eq('request_id', requestId).maybeSingle();
  if (question.error) return { ok: false as const, code: 'unavailable' };
  if (!question.data || question.data.organization_id !== organizationId) return { ok: false as const, code: 'not_found' };
  if (kind === 'clear') {
    const removed = await admin.from('mockup_client_question_answers').delete().eq('question_id', questionId).eq('request_id', requestId);
    if (removed.error) return { ok: false as const, code: 'unavailable' };
  } else {
    const saved = await admin.from('mockup_client_question_answers').upsert({
      question_id: questionId,
      organization_id: organizationId,
      request_id: requestId,
      kind: 'remove',
      body: null,
      updated_at: now,
    }, { onConflict: 'question_id' });
    if (saved.error) return { ok: false as const, code: 'unavailable' };
  }
  const opened = await admin.from('mockup_client_questions')
    .update({ addressed_at: null, addressed_by: null, updated_at: now })
    .eq('id', questionId).eq('request_id', requestId);
  if (opened.error) return { ok: false as const, code: 'unavailable' };
  return { ok: true as const, questionId, kind, body: null };
}

async function placedAnchor(
  admin: ReturnType<typeof createAdminClient>,
  requestId: string,
  input: { mockupPageId?: string | null; anchor?: z.infer<typeof mockupCommentAnchor> },
) {
  if (!input.anchor) return null;
  if (!input.mockupPageId) throw new QuestionInputError(messages.invalid_request, 400);
  if (input.anchor.kind === 'pin') {
    return {
      kind: 'pin', viewport: input.anchor.viewport, xPct: input.anchor.xPct, yPct: input.anchor.yPct,
      selector: input.anchor.selector ?? null,
    };
  }
  const source = await currentPageSource(admin, requestId, input.mockupPageId);
  const row = source ? mockupCommentRow(input.anchor, source) : null;
  if (!row || !('quote' in row) || !row.quote) throw new QuestionInputError('That text is not on this page.', 409);
  return {
    kind: 'highlight', quote: row.quote, start: row.range_start, end: row.range_end,
    prefix: row.quote_prefix, suffix: row.quote_suffix,
  };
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
    const now = new Date().toISOString();
    let saved: { data: unknown; error: { message?: string } | null };
    try {
      if (input.action === 'remove' || input.action === 'clear') {
        const answered = await staffAnswerQuestion(
          ctx.admin, requestId, match.data.organization_id, input.questionId, input.action, now,
        );
        if (!answered.ok) {
          return json({ error: answered.code === 'unavailable' ? 'That question could not be saved.' : messages.not_found, code: answered.code }, answered.code === 'unavailable' ? 503 : 404);
        }
        return json({ ok: true, questionId: answered.questionId, kind: answered.kind, body: answered.body });
      }
      if (input.action === 'reply') {
        saved = await ctx.admin.rpc('reply_mockup_client_question', {
          p_token_hash: null, p_actor: ctx.actor, p_question_id: input.questionId, p_body: input.body, p_now: now,
        });
      } else if (input.action === 'place') {
        saved = await ctx.admin.rpc('place_mockup_client_question', {
          p_actor: ctx.actor, p_request_id: requestId, p_prompt: input.prompt,
          p_page_id: input.mockupPageId ?? null, p_anchor: await placedAnchor(ctx.admin, requestId, input), p_now: now,
        });
      } else {
        saved = await ctx.admin.rpc('curate_mockup_question', {
          p_actor: ctx.actor,
          p_request_id: requestId,
          p_action: input.action,
          p_question_id: 'questionId' in input ? input.questionId : null,
          p_prompt: 'prompt' in input ? input.prompt : null,
          p_page_id: input.action === 'add' ? input.mockupPageId ?? null : null,
          p_now: now,
        });
      }
    } catch (cause) {
      if (cause instanceof QuestionInputError) return json({ error: cause.message }, cause.status);
      return json({ error: 'That question could not be saved.' }, 503);
    }
    const value = saved.data as { ok?: boolean; code?: string; questionId?: string } | null;
    if (saved.error || !value || value.ok === false) {
      const code = value?.code ?? 'invalid_request';
      return json({ error: messages[code] ?? 'That question could not be saved.', code }, saved.error ? 503 : statusFor(code));
    }
    return json({ ok: true, questionId: value.questionId });
  };
}

export function createMockupQuestionPatch(deps = dependencies) {
  return async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
    const ctx = await staffContext(request, deps);
    if (!ctx) return json({ error: 'Unauthorized' }, 401);
    if (ctx.unavailable) return json({ error: 'Memberships unavailable.' }, 503);
    const { id: requestId } = await context.params;
    if (!uuid.test(requestId)) return json({ error: 'Invalid request ID.' }, 400);
    const parsed = patchBody.safeParse(await request.json().catch(() => null));
    const nextPrompt = parsed.success ? normalizeMockupQuestionPrompt(parsed.data.prompt) : null;
    if (!parsed.success || !nextPrompt) return json({ error: messages.invalid_request }, 400);
    const orgs = ctx.members.filter(member => canWriteApproval(member.role)).map(member => member.organization_id);
    if (!orgs.length) return json({ error: messages.forbidden }, 403);
    const match = await ctx.admin.from('approval_requests')
      .select('id,organization_id,item_type,archived_at')
      .eq('id', requestId).in('organization_id', orgs).maybeSingle();
    if (match.error || !match.data || match.data.item_type !== 'mockup') return json({ error: 'Mockup not found.' }, 404);
    if (match.data.archived_at) return json({ error: messages.archived }, 409);
    const saved = await ctx.admin.rpc('curate_mockup_question', {
      p_actor: ctx.actor,
      p_request_id: requestId,
      p_action: 'edit',
      p_question_id: parsed.data.questionId,
      p_prompt: nextPrompt,
      p_page_id: null,
      p_now: new Date().toISOString(),
    });
    const value = saved.data as { ok?: boolean; code?: string; questionId?: string } | null;
    if (saved.error || !value || value.ok === false) {
      const code = value?.code ?? 'invalid_request';
      return json({ error: messages[code] ?? 'That question could not be saved.', code }, saved.error ? 503 : statusFor(code));
    }
    return json({ ok: true, questionId: value.questionId, prompt: nextPrompt });
  };
}

export function createPublicMockupQuestionPatch() {
  return async function PATCH() {
    return json({ error: 'You cannot edit this question.' }, 403);
  };
}

export function createPublicMockupQuestions(deps = dependencies) {
  return async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
    const { token } = await context.params;
    const fail = (status: number, message: string) => json({ error: message }, status);
    if (token.length < 20 || token.length > 500) return fail(404, 'This review link is no longer available.');
    const raw = await request.json().catch(() => null);
    if (raw && typeof raw === 'object' && (('action' in raw && (raw as { action?: unknown }).action === 'edit') || 'prompt' in raw)) {
      return fail(403, 'You cannot edit this question.');
    }
    const parsed = answerBody.safeParse(raw);
    if (!parsed.success) return fail(400, 'Enter an answer, or say this is not needed.');
    if ((parsed.data.kind === 'answer' || parsed.data.kind === 'reply') && !parsed.data.body?.trim()) {
      return fail(400, 'Enter an answer, or say this is not needed.');
    }
    try {
      const admin = deps.createAdminClient();
      const now = new Date().toISOString();
      const saved = parsed.data.kind === 'reply'
        ? await admin.rpc('reply_mockup_client_question', {
          p_token_hash: hashToken(token), p_actor: null, p_question_id: parsed.data.questionId,
          p_body: parsed.data.body?.trim() ?? '', p_now: now,
        })
        : await admin.rpc('answer_mockup_client_question', {
          p_token_hash: hashToken(token),
          p_question_id: parsed.data.questionId,
          p_kind: parsed.data.kind,
          p_body: parsed.data.kind === 'answer' ? parsed.data.body?.trim() ?? null : null,
          p_now: now,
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

export function createStaffMockupQuestionList(deps = dependencies) {
  return async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
    const ctx = await staffContext(request, deps);
    if (!ctx) return json({ error: 'Unauthorized' }, 401);
    if (ctx.unavailable) return json({ error: 'Memberships unavailable.' }, 503);
    const { id: requestId } = await context.params;
    if (!uuid.test(requestId)) return json({ error: 'Invalid request ID.' }, 400);
    const orgs = ctx.members.map(member => member.organization_id);
    if (!orgs.length) return json({ error: messages.forbidden }, 403);
    const match = await ctx.admin.from('approval_requests')
      .select('id,item_type').eq('id', requestId).in('organization_id', orgs).maybeSingle();
    if (match.error || !match.data || match.data.item_type !== 'mockup') return json({ error: 'Mockup not found.' }, 404);
    const loaded = await loadStaffMockupQuestions(ctx.admin, requestId);
    if (loaded.unavailable) return json({ error: 'Questions could not be loaded.' }, 503);
    return json({ questions: loaded.questions.map(staffQuestionForViewer) });
  };
}

export function createPublicMockupQuestionList(deps = dependencies) {
  return async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
    const { token } = await context.params;
    if (token.length < 20 || token.length > 500) return json({ error: 'This review link is no longer available.' }, 404);
    try {
      const admin = deps.createAdminClient();
      const listed = await admin.rpc('list_mockup_client_questions', {
        p_token_hash: hashToken(token),
        p_now: new Date().toISOString(),
      });
      const value = listed.data as { ok?: boolean; questions?: unknown } | null;
      if (listed.error || !value || value.ok === false) {
        return json({ error: 'Questions could not be loaded.' }, listed.error ? 503 : 404);
      }
      return json({ questions: viewerQuestionsFromRpc(value) });
    } catch {
      return json({ error: 'This review link is no longer available.' }, 404);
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
