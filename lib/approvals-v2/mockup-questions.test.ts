import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { hashToken } from '@/lib/approvals/token';
import { createDraft, send } from '../test-support/approval-database';
import { currentItem, migration156, migration157, mockupDatabase, mockupPayload } from './mockup-test-support';
import { clientQuestionsFromRpc, createMockupQuestionCuration, createPublicMockupQuestions } from './mockup-questions';
import { call, hash, member, now, org, owner, viewer } from './test-database';

const migration184 = readFileSync(new URL('../../migrations/184_approval_mockup_client_links.sql', import.meta.url), 'utf8');
const migration185 = readFileSync(new URL('../../migrations/185_mockup_archive_questions.sql', import.meta.url), 'utf8');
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
  await db.query('delete from mockup_client_question_answers where question_id=$1', [hours.id]);
  const cleared = await call(db, 'select list_mockup_client_questions($1,$2) result', [token, now]);
  const clearedHours = cleared.questions.find((question: { prompt: string }) => question.prompt === 'When are you open?');
  assert.equal(clearedHours.answerKind, null);
  assert.equal((await call(db, 'select answer_mockup_client_question($1,$2,$3,$4,$5) result', [token, hours.id, 'answer', 'Weekdays, nine to five', now])).ok, true);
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
  assert.equal((await viewerRoute(new Request('https://agency.test/questions', {
    method: 'POST', body: JSON.stringify({ action: 'clear', questionId }),
  }), { params: Promise.resolve({ id: questionId }) })).status, 403);
});

test('clearing an answer deletes that row only after the review token checks out', async () => {
  const token = 'review-token-with-enough-length';
  const requestId = '11111111-1111-4111-8111-111111111111';
  const ops: string[] = [];
  let questions = [{
    id: questionId, prompt: 'What are your hours?', mockupPageId: 'page', answerKind: 'answer', answerBody: 'Nine to five',
  }];
  let review: { ok?: boolean; code?: string; state?: string; items?: { status?: string }[] } = {
    ok: true, state: 'active', items: [{ status: 'pending' }],
  };
  let hits = 0;
  const route = createPublicMockupQuestions({
    agencyActor: async () => null,
    createAdminClient: () => ({
      rpc: async (name: string) => {
        ops.push(`rpc:${name}`);
        if (name === 'list_mockup_client_questions') return { data: { ok: true, questions } };
        if (name === 'get_approval_by_token') return { data: review };
        return { data: { ok: false, code: 'not_found' } };
      },
      from(table: string) {
        const query = {
          select: () => query,
          eq: (column: string, value: unknown) => { ops.push(`${table}.eq:${column}=${value}`); return query; },
          gt: () => query,
          delete: () => { ops.push(`${table}.delete`); return query; },
          update: (values: unknown) => { ops.push(`${table}.update:${JSON.stringify(values)}`); return query; },
          insert: () => { ops.push(`${table}.insert`); return Promise.resolve({ error: null }); },
          maybeSingle: async () => ({ data: table === 'approval_links' ? { request_id: requestId } : null }),
          then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
            Promise.resolve({ error: null, count: hits }).then(resolve, reject),
        };
        return query;
      },
    }) as never,
  });
  const context = { params: Promise.resolve({ token }) };
  const post = (body: unknown) => route(new Request('https://review.test/questions', {
    method: 'POST', body: JSON.stringify(body),
  }), context);

  const cleared = await post({ questionId, kind: 'clear' });
  assert.equal(cleared.status, 200);
  assert.deepEqual(await cleared.json(), { ok: true, kind: 'clear', body: null });
  assert.equal(ops.includes('rpc:answer_mockup_client_question'), false);
  assert.ok(ops.includes('mockup_client_question_answers.delete'));
  assert.ok(ops.includes(`mockup_client_question_answers.eq:question_id=${questionId}`));
  assert.ok(ops.includes(`mockup_client_question_answers.eq:request_id=${requestId}`));
  assert.ok(ops.some(entry => entry.startsWith('mockup_client_questions.update') && entry.includes('"addressed_at":null')));

  ops.length = 0;
  questions = [];
  const missing = await post({ questionId, kind: 'clear' });
  assert.equal(missing.status, 404);
  assert.match((await missing.json()).error, /not on this review/);
  assert.equal(ops.some(entry => entry.endsWith('.delete')), false);

  ops.length = 0;
  questions = [{ id: questionId, prompt: 'What are your hours?', mockupPageId: 'page', answerKind: 'answer', answerBody: 'Nine to five' }];
  review = { ok: true, state: 'active', items: [{ status: 'approved' }] };
  const finished = await post({ questionId, kind: 'clear' });
  assert.equal(finished.status, 409);
  assert.match((await finished.json()).error, /already finished/);
  assert.equal(ops.some(entry => entry.endsWith('.delete')), false);

  ops.length = 0;
  review = { ok: true, state: 'active', items: [{ status: 'pending' }] };
  hits = 60;
  const limited = await post({ questionId, kind: 'clear' });
  assert.equal(limited.status, 429);
  assert.equal(ops.some(entry => entry.endsWith('.delete')), false);

  ops.length = 0;
  hits = 0;
  review = { ok: false, code: 'expired' };
  const expired = await post({ questionId, kind: 'clear' });
  assert.equal(expired.status, 400);
  assert.match((await expired.json()).error, /expired/);
  assert.equal(ops.some(entry => entry.endsWith('.delete')), false);
});

test('staff can clear an answer and scan stored pages without duplicating a blank', async () => {
  const ops: string[] = [];
  const html = '<p>Open [HOURS] today and mention [HOURS] again.</p>';
  const htmlKey = `${org}/${org}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab.html`;
  const route = createMockupQuestionCuration({
    agencyActor: async () => owner,
    createAdminClient: () => ({
      storage: {
        from: () => ({
          download: async () => ({ data: { type: 'text/html', size: html.length, text: async () => html }, error: null }),
        }),
      },
      from(table: string) {
        const query = {
          select: () => query,
          eq: () => table === 'organization_members'
            ? Promise.resolve({ data: [{ organization_id: org, role: 'member', user_id: owner }] })
            : query,
          in: () => query,
          maybeSingle: async () => {
            if (table === 'approval_requests') return { data: { id: questionId, organization_id: org, item_type: 'mockup', archived_at: null } };
            if (table === 'mockup_client_questions') return { data: { id: questionId } };
            if (table === 'approval_items') return { data: { current_version_id: questionId } };
            if (table === 'approval_item_versions') return { data: { payload: { htmlKey, pages: [{ id: 'page', title: 'Overview', htmlKey }] } } };
            return { data: null };
          },
          delete: () => { ops.push(`${table}.delete`); return query; },
          update: (values: unknown) => { ops.push(`${table}.update:${JSON.stringify(values)}`); return query; },
          then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
            Promise.resolve({ error: null }).then(resolve, reject),
        };
        return query;
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        ops.push(`rpc:${name}:${JSON.stringify(args.p_findings ?? null)}`);
        return { data: { ok: true, inserted: 1, questionId } };
      },
    }) as never,
  });
  const context = { params: Promise.resolve({ id: questionId }) };
  const post = (body: unknown) => route(new Request('https://agency.test/questions', {
    method: 'POST', body: JSON.stringify(body),
  }), context);

  const cleared = await post({ action: 'clear', questionId });
  assert.equal(cleared.status, 200);
  assert.ok(ops.includes('mockup_client_question_answers.delete'));
  assert.ok(ops.some(entry => entry.startsWith('mockup_client_questions.update')));
  assert.equal(ops.some(entry => entry.startsWith('rpc:')), false);

  const scanned = await post({ action: 'scan' });
  assert.equal(scanned.status, 200);
  assert.deepEqual(await scanned.json(), { ok: true, inserted: 1 });
  const findings = ops.find(entry => entry.startsWith('rpc:sync_mockup_placeholders:'));
  assert.ok(findings);
  const parsed = JSON.parse(findings.slice('rpc:sync_mockup_placeholders:'.length)) as { placeholder: string }[];
  assert.deepEqual(parsed.map(item => item.placeholder), ['[HOURS]']);
});
