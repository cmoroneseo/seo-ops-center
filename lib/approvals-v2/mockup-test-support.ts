import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { approvalDatabase, type ApprovalDb } from '../test-support/approval-database';
import { call, client, member, org, task } from './test-database';

export const migration155 = readFileSync(new URL('../../migrations/155_approval_design_mockups.sql', import.meta.url), 'utf8');

export const migration156 = readFileSync(new URL('../../migrations/156_approval_mockup_comment_anchors.sql', import.meta.url), 'utf8');

export const migration157 = readFileSync(new URL('../../migrations/157_approval_comment_soft_delete.sql', import.meta.url), 'utf8');

const migration113 = readFileSync(new URL('../../migrations/113_bot_time_api.sql', import.meta.url), 'utf8');
const botOperations = migration113.slice(
  migration113.indexOf('create table if not exists public.bot_operations'),
  migration113.indexOf('alter table public.tasks'),
);
export const mockupBotId = '0a7cb035-47ca-4a62-9b2a-a84d5cf43f5c';

export async function mockupDatabase(t: TestContext) {
  const db = await approvalDatabase(t);
  await db.exec(`
    create table public.time_logs(id uuid primary key);
    create function uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
    ${botOperations}
    create function storage.foldername(name text) returns text[] language sql immutable as $$
      select (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/')) - 1];
    $$;
    grant usage on schema storage, auth to authenticated, anon, service_role;
    grant select, insert, update, delete on storage.objects to authenticated, anon, service_role;
    grant select on public.organization_members to authenticated, anon;
  `);
  await db.exec(migration155);
  return db;
}

export function mockupPayload(orgId = org, pngs = false) {
  const folder = `${orgId}/${randomUUID()}`;
  return {
    htmlKey: `${folder}/${randomUUID()}.html`,
    ...(pngs ? { desktopPngKey: `${folder}/${randomUUID()}.png`, mobilePngKey: `${folder}/${randomUUID()}.png` } : {}),
  };
}

export function currentItem(db: ApprovalDb, id: string) {
  return db.query<{ id: string; current_version_id: string }>(
    'select id,current_version_id from approval_items where request_id=$1', [id],
  ).then(result => result.rows[0]);
}

export async function seedMockupBot(db: ApprovalDb) {
  await db.query('insert into bot_api_keys(id,organization_id) values($1,$2)', [mockupBotId, org]);
  await db.query("insert into approval_bot_actors(user_id,label) values($1,'Design bot')", [member]);
}

export function createBotMockup(db: ApprovalDb, payload: object, key = mockupBotId) {
  return call(db, "select create_approval_request($1,$2,$3,$4,'mockup','Bot design',null,'[]',$5,'bot',$6) result",
    [member, org, client, task, JSON.stringify([{ position: 1, payload }]), key]);
}
