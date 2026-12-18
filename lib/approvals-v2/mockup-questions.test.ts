import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { hashToken } from '@/lib/approvals/token';
import { createDraft, send } from '../test-support/approval-database';
import { currentItem, migration156, migration157, mockupDatabase, mockupPayload } from './mockup-test-support';
import { clientQuestionsFromRpc, createMockupQuestionCuration, createMockupQuestionPatch, createPublicMockupQuestionPatch, createPublicMockupQuestions, normalizeMockupQuestionPrompt, viewerQuestionsFromRpc } from './mockup-questions';
import { call, hash, member, now, org, owner, viewer } from './test-database';

const migration184 = readFileSync(new URL('../../migrations/184_approval_mockup_client_links.sql', import.meta.url), 'utf8');
const migration185 = readFileSync(new URL('../../migrations/185_mockup_archive_questions.sql', import.meta.url), 'utf8');
const migration186 = readFileSync(new URL('../../migrations/186_mockup_question_threads.sql', import.meta.url), 'utf8');
const questionId = 'a6dfdebf-c2b1-4585-935f-8e58df301fb0';

test('archiving revokes a live link and restoring does not turn that link back on', async t => {
  const db = await mockupDatabase(t);
  await db.exec(migration156);
  await db.exec(migration157);
  await db.exec(migration184);
  await db.exec(migration185);
  assert.ok(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8').includes('create table public.mockup_client_questions'));
  const requestId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const token = hash('archive-link');
  assert.equal((await send(db, requestId, token)).ok, true);
  assert.equal((await db.query<{ revoked_at: string | null }>('select revoked_at from approval_links where request_id=$1', [requestId])).rows[0].revoked_at, null);
  assert.equal((await call(db, 'select archive_approval_request($1,$2,$3) result', [owner, requestId, now])).ok, true);
  const archived = (await db.query<{ revoked: boolean; archived: boolean }>(
    'select revoked_at is not null as revoked, archived_at is not null as archived from approval_links l join approval_requests r on r.id=l.request_id where r.id=$1',
    [requestId],
  )).rows[0];
  assert.deepEqual(archived, { revoked: true, archived: true });
  assert.equal((await call(db, 'select get_approval_by_token($1,$2) result', [token, now])).state, 'revoked');
  assert.equal((await call(db, 'select unarchive_approval_request($1,$2,$3) result', [owner, requestId, now])).ok, true);
  const restored = (await db.query<{ revoked: boolean; archived: boolean }>(
    'select revoked_at is not null as revoked, archived_at is not null as archived from approval_links l join approval_requests r on r.id=l.request_id where r.id=$1',
    [requestId],
  )).rows[0];
  assert.deepEqual(restored, { revoked: true, archived: false });
  assert.equal((await call(db, 'select get_approval_by_token($1,$2) result', [token, now])).state, 'revoked');
});

test('placeholder questions stay private until staff include them, and answers stop once the review is finished', async t => {
  const db = await mockupDatabase(t);
  await db.exec(migration156);
  await db.exec(migration157);
  await db.exec(migration184);
  await db.exec(migration185);
  const requestId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const findings = JSON.stringify([
    { mockupPageId: 'page', placeholder: '[HOURS]', context: 'Open [HOURS] daily', prompt: 'What are your business hours?' },
    { mockupPageId: 'page', placeholder: '[INTERNAL]', context: 'Staff only snippet', prompt: 'What should we put for [INTERNAL]?' },
  ]);
  const sync = (actor = owner) => call(db, 'select sync_mockup_placeholders($1,$2,$3::jsonb,$4) result', [actor, requestId, findings, now]);
  assert.equal((await sync()).inserted, 2);
  assert.equal((await sync()).inserted, 0);
  const rows = (await db.query<{ id: string; placeholder: string; visibility: string; prompt: string }>(
    'select id, placeholder, visibility, prompt from mockup_client_questions where request_id=$1 order by position',
    [requestId],
  )).rows;
  const hidden = rows[1];
  assert.equal((await call(db, 'select curate_mockup_question($1,$2,$3,$4,null,null,$5) result', [owner, requestId, 'dismiss', hidden.id, now])).ok, true);
  assert.equal((await call(db, 'select curate_mockup_question($1,$2,$3,$4,$5,null,$6) result', [owner, requestId, 'edit', rows[0].id, 'When are you open?', now])).ok, true);
  assert.equal((await sync()).inserted, 0);
  const kept = (await db.query<{ visibility: string; prompt: string }>(
    'select visibility, prompt from mockup_client_questions where request_id=$1 order by position',
    [requestId],
  )).rows;
  assert.deepEqual(kept, [
    { visibility: 'client', prompt: 'When are you open?' },
    { visibility: 'dismissed', prompt: 'What should we put for [INTERNAL]?' },
  ]);
  const added = await call(db, 'select curate_mockup_question($1,$2,$3,null,$4,null,$5) result', [owner, requestId, 'add', 'Anything else we should know?', now]);
  assert.equal(added.ok, true);
  assert.equal((await call(db, 'select curate_mockup_question($1,$2,$3,null,$4,null,$5) result', [viewer, requestId, 'add', 'Nope', now])).code, 'forbidden');

  const token = hash('client-questions');
  assert.equal((await send(db, requestId, token)).ok, true);
  const listed = await call(db, 'select list_mockup_client_questions($1,$2) result', [token, now]);
  assert.equal(listed.ok, true);
  const payload = JSON.stringify(listed);
  assert.match(payload, /When are you open\?/);
  assert.match(payload, /Anything else we should know\?/);
  assert.doesNotMatch(payload, /INTERNAL|Staff only snippet|dismissed|placeholder|context/);
  const hours = listed.questions.find((question: { prompt: string }) => question.prompt === 'When are you open?');
  const first = await call(db, 'select answer_mockup_client_question($1,$2,$3,$4,$5) result', [token, hours.id, 'answer', 'Weekdays, nine to five', now]);
  assert.equal(first.ok, true, JSON.stringify(first));
  const updated = await call(db, 'select answer_mockup_client_question($1,$2,$3,$4,$5) result', [token, hours.id, 'answer', 'Weekdays, eight to four', now]);
  assert.equal(updated.body, 'Weekdays, eight to four');
  assert.equal((await db.query('select count(*)::int as n from mockup_client_question_answers where question_id=$1', [hours.id])).rows[0].n, 1);
  const removed = await call(db, 'select answer_mockup_client_question($1,$2,$3,null,$4) result', [token, added.questionId, 'remove', now]);
  assert.deepEqual({ kind: removed.kind, body: removed.body }, { kind: 'remove', body: null });
  assert.equal((await call(db, 'select answer_mockup_client_question($1,$2,$3,$4,$5) result', [token, hidden.id, 'answer', 'Should fail', now])).code, 'not_found');
  assert.equal((await call(db, 'select answer_mockup_client_question($1,$2,$3,$4,$5) result', [hash('other-client'), hours.id, 'answer', 'Nope', now])).code, 'not_found');
  assert.equal((await call(db, 'select curate_mockup_question($1,$2,$3,$4,null,null,$5) result', [owner, requestId, 'address', hours.id, now])).ok, true);
  assert.equal((await call(db, 'select answer_mockup_client_question($1,$2,$3,$4,$5) result', [token, hours.id, 'answer', 'Updated after', now])).ok, true);
  assert.equal((await db.query<{ addressed_at: string | null }>('select addressed_at from mockup_client_questions where id=$1', [hours.id])).rows[0].addressed_at, null);

  const item = await currentItem(db, requestId);
  assert.equal((await call(db, 'select submit_approval($1,$2,null,$3) result', [token, JSON.stringify({
    idempotencyKey: 'finish-review', requestHash: hash('finish-review'), respondentName: 'Casey Client',
    displayedVersionIds: [item.current_version_id],
    decisions: [{ itemId: item.id, versionId: item.current_version_id, decision: 'approved' }],
    answers: [],
  }), now])).ok, true);
  assert.equal((await call(db, 'select answer_mockup_client_question($1,$2,$3,$4,$5) result', [token, hours.id, 'answer', 'Too late', now])).code, 'finalized');

  await db.exec('set role anon');
  await assert.rejects(db.query('select public.list_mockup_client_questions($1,$2)', [token, now]), /permission denied/i);
  await db.exec('reset role');
  await db.exec('set role authenticated');
  await assert.rejects(db.query(
    `insert into public.mockup_client_questions(organization_id,request_id,prompt,source,position) values($1,$2,'Leak','custom',9)`,
    [org, requestId],
  ), /permission denied/i);
  await db.exec('reset role');
  assert.equal((await call(db, 'select archive_approval_request($1,$2,$3) result', [member, requestId, now])).ok, true);
  assert.equal((await call(db, 'select list_mockup_client_questions($1,$2) result', [token, now])).code, 'not_found');
});

test('the client payload keeps only the question, the page, and the answer', () => {
  const shown = clientQuestionsFromRpc({
    questions: [{
      id: questionId, prompt: 'What are your business hours?', mockupPageId: 'page', answerKind: 'answer', answerBody: 'Nine to five',
      placeholder: '[HOURS]', context: 'secret snippet', visibility: 'client',
    }, { id: 'not-a-uuid', prompt: 'Drop me' }],
  });
  assert.deepEqual(shown, [{
    id: questionId, prompt: 'What are your business hours?', mockupPageId: 'page', answer: { kind: 'answer', body: 'Nine to five' },
    addressed: false,
  }]);
  assert.equal(JSON.stringify(shown).includes('secret snippet'), false);
  assert.equal(JSON.stringify(shown).includes('[HOURS]'), false);
});

test('question routes refuse a blank answer and never describe a hidden question', async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const token = 'review-token-with-enough-length';
  const publicRoute = createPublicMockupQuestions({
    agencyActor: async () => null,
    createAdminClient: () => ({
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        return { data: { ok: false, code: 'not_found' } };
      },
    }) as never,
  });
  const context = { params: Promise.resolve({ token }) };
  const post = (body: unknown) => publicRoute(new Request('https://review.test/questions', {
    method: 'POST', body: JSON.stringify(body),
  }), context);
  assert.equal((await post({ questionId, kind: 'answer', body: '   ' })).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await post({ action: 'edit', questionId, prompt: 'Reword this' })).status, 403);
  assert.equal((await createPublicMockupQuestionPatch()()).status, 403);
  assert.equal(calls.length, 0);
  const hidden = await post({ questionId, kind: 'remove' });
  assert.equal(hidden.status, 404);
  const hiddenBody = await hidden.json();
  assert.match(hiddenBody.error, /not on this review/);
  assert.doesNotMatch(hiddenBody.error, /dismiss|placeholder|internal/i);
  assert.equal(calls[0].args.p_token_hash, hashToken(token));
  assert.equal(calls[0].args.p_body, null);

  const staffCalls: { name: string; args: Record<string, unknown> }[] = [];
  const staff = createMockupQuestionCuration({
    agencyActor: async () => owner,
    createAdminClient: () => ({
      from(table: string) {
        const rows = table === 'organization_members' ? [{ organization_id: org, role: 'member', user_id: owner }]
          : table === 'approval_requests' ? [{ id: questionId, organization_id: org, item_type: 'mockup', archived_at: null }]
            : [];
        let candidates = rows.map(row => ({ ...row }));
        const query = {
          select: () => query,
          eq: (column: string, value: unknown) => {
            candidates = candidates.filter(row => row[column as keyof typeof row] === value);
            if (table === 'organization_members') return Promise.resolve({ data: candidates });
            return query;
          },
          in: (column: string, values: unknown[]) => {
            candidates = candidates.filter(row => values.includes(row[column as keyof typeof row]));
            return query;
          },
          maybeSingle: async () => ({ data: candidates[0] ?? null }),
        };
        return query;
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        staffCalls.push({ name, args });
        return { data: { ok: true, questionId } };
      },
    }) as never,
  });
  const saved = await staff(new Request('https://agency.test/questions', {
    method: 'POST', body: JSON.stringify({ action: 'edit', questionId, prompt: 'When are you open?' }),
  }), { params: Promise.resolve({ id: questionId }) });
  assert.equal(saved.status, 200);
  assert.equal(staffCalls[0].name, 'curate_mockup_question');
  assert.equal(staffCalls[0].args.p_action, 'edit');
  assert.equal(staffCalls[0].args.p_prompt, 'When are you open?');
  const viewerRoute = createMockupQuestionCuration({
    agencyActor: async () => viewer,
    createAdminClient: () => ({
      from: () => {
        const query = {
          select: () => query,
          eq: () => Promise.resolve({ data: [{ organization_id: org, role: 'viewer' }] }),
        };
        return query;
      },
      rpc: async () => { throw new Error('viewer must not write'); },
    }) as never,
  });
  assert.equal((await viewerRoute(new Request('https://agency.test/questions', {
    method: 'POST', body: JSON.stringify({ action: 'add', prompt: 'Nope' }),
  }), { params: Promise.resolve({ id: questionId }) })).status, 403);
});

test('staff prompt edits trim wording, reject blanks, and stay off the client link', async () => {
  assert.equal(normalizeMockupQuestionPrompt('  When are you open?  '), 'When are you open?');
  assert.equal(normalizeMockupQuestionPrompt('   '), null);
  assert.equal(normalizeMockupQuestionPrompt('x'.repeat(501)), null);
  assert.equal(normalizeMockupQuestionPrompt(12), null);

  const staffCalls: { name: string; args: Record<string, unknown> }[] = [];
  const staff = createMockupQuestionPatch({
    agencyActor: async () => owner,
    createAdminClient: () => ({
      from(table: string) {
        const rows = table === 'organization_members' ? [{ organization_id: org, role: 'member', user_id: owner }]
          : table === 'approval_requests' ? [{ id: questionId, organization_id: org, item_type: 'mockup', archived_at: null }]
            : [];
        let candidates = rows.map(row => ({ ...row }));
        const query = {
          select: () => query,
          eq: (column: string, value: unknown) => {
            candidates = candidates.filter(row => row[column as keyof typeof row] === value);
            if (table === 'organization_members') return Promise.resolve({ data: candidates });
            return query;
          },
          in: (column: string, values: unknown[]) => {
            candidates = candidates.filter(row => values.includes(row[column as keyof typeof row]));
            return query;
          },
          maybeSingle: async () => ({ data: candidates[0] ?? null }),
        };
        return query;
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        staffCalls.push({ name, args });
        return { data: { ok: true, questionId } };
      },
    }) as never,
  });
  const saved = await staff(new Request('https://agency.test/questions', {
    method: 'PATCH', body: JSON.stringify({ questionId, prompt: '  When are you open?  ' }),
  }), { params: Promise.resolve({ id: questionId }) });
  assert.equal(saved.status, 200);
  assert.equal(staffCalls[0].name, 'curate_mockup_question');
  assert.equal(staffCalls[0].args.p_action, 'edit');
  assert.equal(staffCalls[0].args.p_prompt, 'When are you open?');
  assert.equal((await staff(new Request('https://agency.test/questions', {
    method: 'PATCH', body: JSON.stringify({ questionId, prompt: '   ' }),
  }), { params: Promise.resolve({ id: questionId }) })).status, 400);

  const outsider = createMockupQuestionPatch({
    agencyActor: async () => owner,
    createAdminClient: () => ({
      from(table: string) {
        const rows = table === 'organization_members' ? [{ organization_id: org, role: 'member', user_id: owner }] : [];
        let candidates = rows.map(row => ({ ...row }));
        const query = {
          select: () => query,
          eq: (column: string, value: unknown) => {
            candidates = candidates.filter(row => row[column as keyof typeof row] === value);
            if (table === 'organization_members') return Promise.resolve({ data: candidates });
            return query;
          },
          in: () => query,
          maybeSingle: async () => ({ data: null }),
        };
        return query;
      },
      rpc: async () => { throw new Error('outsider must not edit'); },
    }) as never,
  });
  assert.equal((await outsider(new Request('https://agency.test/questions', {
    method: 'PATCH', body: JSON.stringify({ questionId, prompt: 'Nope' }),
  }), { params: Promise.resolve({ id: questionId }) })).status, 404);

  const viewerPatch = createMockupQuestionPatch({
    agencyActor: async () => viewer,
    createAdminClient: () => ({
      from: () => {
        const query = {
          select: () => query,
          eq: () => Promise.resolve({ data: [{ organization_id: org, role: 'viewer' }] }),
        };
        return query;
      },
      rpc: async () => { throw new Error('viewer must not write'); },
    }) as never,
  });
  assert.equal((await viewerPatch(new Request('https://agency.test/questions', {
    method: 'PATCH', body: JSON.stringify({ questionId, prompt: 'Nope' }),
  }), { params: Promise.resolve({ id: questionId }) })).status, 403);
  assert.equal((await createMockupQuestionPatch({
    agencyActor: async () => null,
    createAdminClient: () => { throw new Error('signed out'); },
  })(new Request('https://agency.test/questions', {
    method: 'PATCH', body: JSON.stringify({ questionId, prompt: 'Nope' }),
  }), { params: Promise.resolve({ id: questionId }) })).status, 401);
});

test('the viewer payload keeps a blank and replies, and drops staff-only context', () => {
  const shown = viewerQuestionsFromRpc({
    questions: [{
      id: questionId, prompt: 'What are your business hours?', mockupPageId: null, answerKind: 'answer', answerBody: 'Nine to five',
      blank: '[HOURS]', context: 'secret snippet', placeholder: '[HOURS]', addressed: false,
      replies: [{ id: 'b6dfdebf-c2b1-4585-935f-8e58df301fb0', role: 'staff', body: 'Weekdays only.', at: '2026-12-02T00:00:00Z' }],
    }],
  });
  assert.equal(shown[0].blank, '[HOURS]');
  assert.equal(shown[0].mockupPageId, null);
  assert.deepEqual(shown[0].replies.map(reply => reply.body), ['Weekdays only.']);
  assert.equal(JSON.stringify(shown).includes('secret snippet'), false);
  assert.equal(JSON.stringify(shown).includes('placeholder'), false);
});

test('threads keep the original answer, undo a removal, and place a pin', async t => {
  const db = await mockupDatabase(t);
  await db.exec(migration156);
  await db.exec(migration157);
  await db.exec(migration184);
  await db.exec(migration185);
  await db.exec(migration186);
  assert.ok(readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8').includes('create table if not exists public.mockup_client_question_replies'));
  const requestId = await createDraft(db, { itemType: 'mockup', items: [{ position: 1, payload: mockupPayload() }] });
  const added = await call(db, 'select curate_mockup_question($1,$2,$3,null,$4,null,$5) result', [owner, requestId, 'add', 'What are your business hours?', now]);
  assert.equal(added.ok, true);
  const token = hash('thread-link');
  assert.equal((await send(db, requestId, token)).ok, true);
  const answer = await call(db, 'select answer_mockup_client_question($1,$2,$3,$4,$5) result', [token, added.questionId, 'answer', 'Nine to five', now]);
  assert.equal(answer.ok, true);
  const follow = await call(db, 'select reply_mockup_client_question($1,null,$2,$3,$4) result', [token, added.questionId, 'Does Saturday count?', now]);
  assert.equal(follow.ok, true, JSON.stringify(follow));
  const later = new Date(Date.parse(now) + 60_000).toISOString();
  const staff = await call(db, 'select reply_mockup_client_question(null,$1,$2,$3,$4) result', [owner, added.questionId, 'Weekdays only.', later]);
  assert.equal(staff.role, 'staff');
  assert.equal((await call(db, 'select reply_mockup_client_question(null,$1,$2,$3,$4) result', [viewer, added.questionId, 'Nope', now])).code, 'forbidden');
  const listed = await call(db, 'select list_mockup_client_questions($1,$2) result', [token, now]);
  const question = listed.questions.find((row: { id: string }) => row.id === added.questionId);
  assert.equal(question.answerBody, 'Nine to five');
  assert.deepEqual(question.replies.map((reply: { role: string; body: string }) => [reply.role, reply.body]), [
    ['client', 'Does Saturday count?'],
    ['staff', 'Weekdays only.'],
  ]);
  assert.equal((await db.query('select count(*)::int as n from mockup_client_question_answers where question_id=$1', [added.questionId])).rows[0].n, 1);
  assert.doesNotMatch(JSON.stringify(listed), /secret snippet|dismissed|"placeholder"|"context"/);

  const removed = await call(db, 'select answer_mockup_client_question($1,$2,$3,null,$4) result', [token, added.questionId, 'remove', now]);
  assert.equal(removed.kind, 'remove');
  const cleared = await call(db, 'select answer_mockup_client_question($1,$2,$3,null,$4) result', [token, added.questionId, 'clear', now]);
  assert.equal(cleared.kind, 'clear');
  const restored = await call(db, 'select list_mockup_client_questions($1,$2) result', [token, now]);
  assert.equal(restored.questions.find((row: { id: string }) => row.id === added.questionId).answerKind, null);
  assert.equal((await db.query('select count(*)::int as n from mockup_client_question_answers where question_id=$1', [added.questionId])).rows[0].n, 0);
  assert.equal(restored.questions.find((row: { id: string }) => row.id === added.questionId).replies.length, 2);

  const pin = await call(db, 'select place_mockup_client_question($1,$2,$3,$4,$5::jsonb,$6) result', [
    owner, requestId, 'Is this the right spot?', 'page', JSON.stringify({ kind: 'pin', viewport: 'desktop', xPct: 12.5, yPct: 40 }), now,
  ]);
  assert.equal(pin.ok, true, JSON.stringify(pin));
  const placed = (await db.query<{ anchor_kind: string; pin_x_pct: string }>(
    'select anchor_kind, pin_x_pct::text from mockup_client_questions where id=$1', [pin.questionId],
  )).rows[0];
  assert.equal(placed.anchor_kind, 'pin');
  assert.equal(Number(placed.pin_x_pct), 12.5);

  await db.exec('set role anon');
  await assert.rejects(db.query('select public.reply_mockup_client_question($1,null,$2,$3,$4)', [token, added.questionId, 'Nope', now]), /permission denied/i);
  await db.exec('reset role');
  await db.exec('set role authenticated');
  await assert.rejects(db.query(
    `insert into public.mockup_client_question_replies(organization_id,request_id,question_id,author_role,body) values($1,$2,$3,'client','Leak')`,
    [org, requestId, added.questionId],
  ), /permission denied/i);
  await db.exec('reset role');
});
