import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { uuid } from '@/lib/approvals-v2/list';
import { mockupDocUrl, mockupFiles, mockupPayloadSchema, validMockupFile } from '@/lib/approvals-v2/mockup';
import { mockupStorage, newMockupObjectKey, signMockupUpload, verifyMockupUpload } from '@/lib/approvals-v2/mockup-storage';
import { json, sqlStatus } from '@/lib/approvals-v2/staff';
import { createAdminClient } from '@/lib/supabase/admin';
import { authenticateBotRequest, verifyBotKey, type BotKeyRecord } from './auth';
import { resolveBotActorLookup } from './keys';
import { hashBotRequest, idempotencyKeyOf, rejectForbidden } from './request';

const slots = { html: 'htmlKey', desktop_png: 'desktopPngKey', mobile_png: 'mobilePngKey' } as const;
const kind = z.enum(['html', 'desktop_png', 'mobile_png']);
const id = z.string().regex(uuid).toLowerCase();
const title = z.string().trim().min(1).max(200);
const common = {
  idempotencyKey: z.string(),
  taskId: id,
  clientId: id.optional(),
  approvalId: id.optional(),
  title: title.optional(),
  docUrl: mockupDocUrl.optional(),
};

function validSlots(files: { kind: string }[]) {
  const kinds = new Set(files.map(file => file.kind));
  return kinds.has('html') && kinds.size === files.length;
}

const reserveSchema = z.strictObject({
  ...common,
  files: z.array(z.strictObject({ kind, contentType: z.string(), size: z.number() })).max(3)
    .refine(files => validSlots(files) && files.every(file => validMockupFile(slots[file.kind], file.contentType, file.size))),
});
const completeSchema = z.strictObject({
  ...common,
  uploadId: id.optional(),
  files: z.array(z.strictObject({ kind, objectKey: z.string().max(120) })).max(3).refine(validSlots),
});
const storedFile = z.object({ objectKey: z.string(), size: z.number() });
const reservationSchema = z.object({
  kind: z.literal('mockup_reservation'),
  target: z.object({ taskId: id, clientId: id, approvalId: id.optional(), itemId: id.optional(), expectedVersionId: id.optional() }),
  files: z.object({ htmlKey: storedFile, desktopPngKey: storedFile.optional(), mobilePngKey: storedFile.optional() }),
  title: title.optional(),
  docUrl: mockupDocUrl.optional(),
  completed: z.literal(true).optional(),
});
const receiptSchema = z.object({ ok: z.literal(true), approvalId: id, itemId: id, versionId: id, versionNo: z.number().int().positive() });

type Admin = ReturnType<typeof createAdminClient>;
type Dependencies = { createAdminClient: () => Admin; resolveBotActorLookup: typeof resolveBotActorLookup };
type Identity = { idempotencyKey: string; requestHash: string };
type Reservation = z.infer<typeof reservationSchema>;

const unavailable = () => fail(503, 'unavailable', 'The mockup upload service is unavailable. Retry the same request.');
const conflict = () => fail(409, 'idempotency_conflict', 'That idempotencyKey was already used for a different request.');
const inProgress = () => fail(409, 'idempotency_in_progress', 'This operation is still running. Retry the same request.');
const alreadyCompleted = () => fail(409, 'upload_completed', 'This reservation has already been completed.');

function fail(status: number, code: string, error: string) {
  return json({ code, error }, status);
}
function scopedOperations(admin: Admin, key: BotKeyRecord) {
  return admin.from('bot_operations').select('id,request_hash,status,response')
    .eq('bot_key_id', key.id).eq('organization_id', key.organizationId);
}

async function reserveTarget(admin: Admin, orgId: string, input: z.infer<typeof reserveSchema>): Promise<Reservation['target'] | Response> {
  const task = await admin.from('tasks').select('client_id')
    .eq('id', input.taskId).eq('organization_id', orgId).maybeSingle();
  if (task.error) throw task.error;
  const clientId = task.data?.client_id;
  if (!clientId || input.clientId && input.clientId !== clientId) {
    return fail(404, 'task_not_found', 'Task not found for this client and organization.');
  }
  const target = { taskId: input.taskId, clientId };
  if (!input.approvalId) return target;
  const approval = await admin.from('approval_requests').select('archived_at')
    .eq('id', input.approvalId).eq('organization_id', orgId).eq('client_id', clientId)
    .eq('task_id', input.taskId).eq('item_type', 'mockup').maybeSingle();
  if (approval.error) throw approval.error;
  if (!approval.data) return fail(404, 'not_found', 'Mockup approval not found for this task.');
  if (approval.data.archived_at) return fail(409, 'archived', 'This mockup is archived.');
  const item = await admin.from('approval_items').select('id,current_version_id')
    .eq('request_id', input.approvalId).eq('organization_id', orgId).eq('item_type', 'mockup').maybeSingle();
  if (item.error) throw item.error;
  if (!item.data?.current_version_id) return fail(404, 'not_found', 'Mockup item not found.');
  return { ...target, approvalId: input.approvalId, itemId: item.data.id, expectedVersionId: item.data.current_version_id };
}

async function reserve(admin: Admin, key: BotKeyRecord, identity: Identity, input: z.infer<typeof reserveSchema>) {
  const lookup = () => scopedOperations(admin, key).eq('idempotency_key', identity.idempotencyKey).maybeSingle();
  let { data, error } = await lookup();
  if (error) throw error;
  if (!data) {
    const target = await reserveTarget(admin, key.organizationId, input);
    if (target instanceof Response) return target;
    const uploadId = randomUUID();
    const files = Object.fromEntries(input.files.map(file => {
      const slot = slots[file.kind];
      return [slot, { objectKey: newMockupObjectKey(key.organizationId, uploadId, slot), size: file.size }];
    }));
    const now = new Date().toISOString();
    const inserted = await admin.from('bot_operations').insert({
      id: uploadId, organization_id: key.organizationId, bot_key_id: key.id, task_id: target.taskId,
      idempotency_key: identity.idempotencyKey, request_hash: identity.requestHash,
      status: 'completed', completed_at: now, http_status: 200,
      response: { kind: 'mockup_reservation', target, files, title: input.title, docUrl: input.docUrl },
    }).select('id,request_hash,status,response').single();
    if (inserted.error?.code === '23505') {
      ({ data, error } = await lookup());
      if (error || !data) return unavailable();
    } else {
      if (inserted.error || !inserted.data) return unavailable();
      data = inserted.data;
    }
  }
  if (data.request_hash !== identity.requestHash) return conflict();
  const reservation = reservationSchema.safeParse(data.response);
  if (!reservation.success) return unavailable();
  if (reservation.data.completed) return alreadyCompleted();
  const storage = mockupStorage(admin);
  const uploads = await Promise.all(input.files.map(async ({ kind }) => {
    const slot = slots[kind];
    const file = reservation.data.files[slot];
    if (!file) return null;
    const { objectKey } = file;
    const signedUrl = await signMockupUpload(storage, objectKey);
    return { kind, objectKey, signedUrl, method: 'PUT', headers: { 'Content-Type': mockupFiles[slot].mime, 'x-upsert': 'false' } };
  }));
  if (uploads.some(upload => !upload?.signedUrl)) return unavailable();
  return json({ ok: true, uploadId: data.id, uploads });
}

function completionResponse(data: unknown) {
  const receipt = receiptSchema.safeParse(data);
  if (!receipt.success) return unavailable();
  const reviewUrl = `/approvals/${receipt.data.approvalId}`;
  return json({ ...receipt.data, reviewUrl, viewerUrl: `${reviewUrl}/mockup` });
}

async function replayCompletion(admin: Admin, key: BotKeyRecord, identity: Identity) {
  const previous = await scopedOperations(admin, key).eq('idempotency_key', identity.idempotencyKey).maybeSingle();
  if (previous.error) throw previous.error;
  if (!previous.data) return null;
  if (previous.data.request_hash !== identity.requestHash) return conflict();
  return previous.data.status === 'completed' ? completionResponse(previous.data.response) : inProgress();
}

async function complete(
  admin: Admin, key: BotKeyRecord, identity: Identity, input: z.infer<typeof completeSchema>, deps: Dependencies,
) {
  const previous = await replayCompletion(admin, key, identity);
  if (previous) return previous;
  const objectKeys = Object.fromEntries(input.files.map(file => [slots[file.kind], file.objectKey]));
  const payload = mockupPayloadSchema.safeParse(objectKeys);
  if (!payload.success) return fail(400, 'invalid_upload', 'Send the object keys returned by the reservation.');
  const [orgId, uploadId] = payload.data.htmlKey.split('/');
  if (orgId !== key.organizationId || input.uploadId && input.uploadId !== uploadId) {
    return fail(400, 'invalid_upload', 'Upload is outside this organization or reservation.');
  }
  const row = await scopedOperations(admin, key).eq('id', uploadId).eq('status', 'completed').maybeSingle();
  if (row.error) throw row.error;
  const reservation = reservationSchema.safeParse(row.data?.response);
  if (!reservation.success) return fail(404, 'upload_not_found', 'Upload reservation not found.');
  const { target, files, completed } = reservation.data;
  if (target.taskId !== input.taskId || (input.clientId && target.clientId !== input.clientId)
    || (input.approvalId && target.approvalId !== input.approvalId)) {
    return fail(404, 'not_found', 'Upload reservation not found for this task, client and approval.');
  }
  if (completed) {
    // A concurrent complete may have committed after the first lookup.
    return (await replayCompletion(admin, key, identity)) ?? alreadyCompleted();
  }
  if (Object.keys(files).length !== input.files.length || input.files.some(file => files[slots[file.kind]]?.objectKey !== file.objectKey)) {
    return fail(400, 'invalid_upload', 'Send every object key returned by the reservation.');
  }
  const storage = mockupStorage(admin);
  const verified = await Promise.all(input.files.map(({ kind, objectKey }) => {
    const slot = slots[kind];
    return verifyMockupUpload(storage, orgId, slot, objectKey, files[slot]?.size);
  }));
  if (verified.some(valid => !valid)) return fail(400, 'invalid_upload', 'An upload is missing or has the wrong content type or size.');
  let lookup: ReturnType<typeof resolveBotActorLookup>;
  try {
    lookup = deps.resolveBotActorLookup();
  } catch {
    return fail(409, 'actor_not_found', 'The mockup could not be attributed.');
  }
  const actor = await admin.from('users').select('id').eq(lookup.kind, lookup.value).maybeSingle();
  if (actor.error) throw actor.error;
  if (!actor.data) return fail(409, 'actor_not_found', 'The mockup could not be attributed.');
  const docUrl = input.docUrl ?? reservation.data.docUrl;
  const { data, error } = await admin.rpc('complete_bot_mockup_upload', {
    p_actor: actor.data.id, p_bot_key_id: key.id, p_organization_id: orgId, p_upload_id: uploadId,
    p_idempotency_key: identity.idempotencyKey, p_request_hash: identity.requestHash,
    p_title: input.title ?? reservation.data.title ?? 'Design mockup',
    p_payload: { ...payload.data, ...(docUrl ? { docUrl } : {}) },
  });
  if (error) throw error;
  if (data?.ok === true) return completionResponse(data);
  const code = data?.code ?? 'invalid_request';
  if (code === 'idempotency_conflict') return conflict();
  if (code === 'idempotency_in_progress') return inProgress();
  if (code === 'upload_completed') return alreadyCompleted();
  return fail(code === 'upload_not_found' ? 404 : sqlStatus(code), code, 'The mockup could not be saved.');
}

export function createBotMockupRoute(
  operation: 'reserve' | 'complete',
  deps: Dependencies = { createAdminClient, resolveBotActorLookup },
) {
  return async function POST(request: Request) {
    try {
      const auth = await authenticateBotRequest(request, token => verifyBotKey(token, deps.createAdminClient));
      if ('response' in auth) return auth.response;
      const body: unknown = await request.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'invalid_request', 'Send a JSON object.');
      const record = body as Record<string, unknown>;
      const forbidden = rejectForbidden(record);
      if (forbidden) return fail(forbidden.status, forbidden.code, forbidden.error);
      const idempotency = idempotencyKeyOf(record);
      if ('ok' in idempotency) return fail(idempotency.status, idempotency.code, idempotency.error);
      const identity = () => ({ idempotencyKey: idempotency.key, requestHash: hashBotRequest({ operation: `mockup_${operation}`, body }) });
      const admin = deps.createAdminClient();
      if (operation === 'reserve') {
        const input = reserveSchema.safeParse(body);
        if (input.success) return await reserve(admin, auth.key, identity(), input.data);
      } else {
        const input = completeSchema.safeParse(body);
        if (input.success) return await complete(admin, auth.key, identity(), input.data, deps);
      }
      return fail(400, 'invalid_request', 'Check the task, mockup files, and HTTPS spec link.');
    } catch {
      return unavailable();
    }
  };
}
