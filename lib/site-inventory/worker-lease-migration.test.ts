import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = readFileSync(new URL('../../migrations/159_site_crawl_run_worker.sql', import.meta.url), 'utf8');
const RUN = '00000000-0000-0000-0000-000000000001';
const DONE = '00000000-0000-0000-0000-000000000002';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('159 worker lease: exclusive, renewable, expiring, releasable only by its owner, idempotent to apply', async t => {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(`create role anon; create role authenticated; create role service_role;
        create table public.site_crawl_runs (id uuid primary key, status text not null, updated_at timestamptz default now());
        insert into public.site_crawl_runs(id,status) values ('${RUN}','running'),('${DONE}','completed');`);
    await db.exec(migration);
    await db.exec(migration);
    const claim = async (run: string, token: string, renew: boolean) =>
        ((await db.query<{ ok: boolean }>(`select public.claim_site_crawl_run_worker('${run}','${token}',${renew}) as ok`)).rows[0].ok);
    const lease = async () => (await db.query<{ worker_token: string | null }>(`select worker_token from public.site_crawl_runs where id='${RUN}'`)).rows[0].worker_token;

    assert.equal(await claim(RUN, A, false), true);
    assert.equal(await claim(RUN, B, false), false, 'second worker is refused while the lease is live');
    assert.equal(await claim(RUN, A, true), true);
    assert.equal(await claim(RUN, B, true), false, 'a non-owner cannot renew');
    await db.exec(`update public.site_crawl_runs set worker_lease_expires_at = now() - interval '1 second' where id='${RUN}'`);
    assert.equal(await claim(RUN, A, true), false, 'an expired lease cannot be renewed');
    assert.equal(await claim(RUN, B, false), true, 'an expired lease can be taken over');
    await db.exec(`select public.release_site_crawl_run_worker('${RUN}','${A}')`);
    assert.equal(await lease(), B, 'releasing with a stale token does not clear the new owner');
    await db.exec(`select public.release_site_crawl_run_worker('${RUN}','${B}')`);
    assert.equal(await lease(), null);
    assert.equal(await claim(DONE, A, false), false, 'finished runs are never claimed');
});
