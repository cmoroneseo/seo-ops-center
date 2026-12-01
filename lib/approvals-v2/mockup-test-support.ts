import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { approvalDatabase, type ApprovalDb } from '../test-support/approval-database';
import { org } from './test-database';

export const migration155 = readFileSync(new URL('../../migrations/155_approval_design_mockups.sql', import.meta.url), 'utf8');

export async function mockupDatabase(t: TestContext) {
  const db = await approvalDatabase(t);
  await db.exec(`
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
