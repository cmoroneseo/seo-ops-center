import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';

import { recordInternalLinks } from './runner';

const scope = { organizationId: 'org', clientId: 'client', runId: 'run' };
const url = (index: number) => `https://example.com/page-${index}`;
const link = (index: number, anchor = 'link', raw = url(index)) => ({
    normalized: url(index), raw, anchor, nofollow: index % 2 === 0, count: index + 1,
});

function fakeAdmin({ ensureFailure, enqueueFailure, bulkFailure, rowFailure }: {
    ensureFailure?: string;
    enqueueFailure?: string;
    bulkFailure?: 'return' | 'throw';
    rowFailure?: string;
} = {}) {
    const events: [string, string][] = [];
    const writes: (Record<string, unknown> | Record<string, unknown>[])[] = [];
    const summaries: Record<string, unknown>[] = [];
    let concurrent = 0;
    let peak = 0;
    let checkpoints = 0;
    const admin = {
        async rpc(name: string, args: { p_raw_url: string; p_normalized_url: string; p_depth: number; p_sources: string[] }) {
            if (name === 'ensure_site_page_url') {
                events.push(['ensure', args.p_raw_url]);
                peak = Math.max(peak, ++concurrent);
                await Promise.resolve();
                concurrent--;
                events.push(['ensured', args.p_raw_url]);
                if (args.p_normalized_url === ensureFailure) return { error: new Error('ensure failed') };
                return { data: { id: 'url', site_page_id: args.p_normalized_url } };
            }
            assert.equal(name, 'enqueue_site_crawl_target');
            assert.equal(args.p_depth, 3);
            assert.deepEqual(args.p_sources, ['internal']);
            events.push(['enqueue', args.p_raw_url]);
            if (args.p_normalized_url === enqueueFailure) return { error: new Error('enqueue failed') };
            return { data: true };
        },
        from(table: string) {
            if (table === 'site_link_observations') return {
                async upsert(rows: (typeof writes)[number], options: { onConflict: string }) {
                    assert.equal(options.onConflict, 'source_snapshot_id,destination_normalized_url,anchor_text,nofollow');
                    writes.push(rows);
                    if (Array.isArray(rows)) {
                        if (bulkFailure === 'throw') throw new Error('bulk failed');
                        if (bulkFailure === 'return') return { error: new Error('bulk failed') };
                    } else if (rows.destination_normalized_url === rowFailure) {
                        return { error: new Error('row failed') };
                    }
                    return { error: null };
                },
            };
            assert.equal(table, 'site_crawl_runs');
            return {
                update(values: Record<string, unknown>) {
                    return { async eq(column: string, id: string) {
                        assert.deepEqual([column, id], ['id', scope.runId]);
                        summaries.push(values);
                    } };
                },
            };
        },
    } as unknown as SupabaseClient;
    return {
        events, writes, summaries, peak: () => peak, checkpoints: () => checkpoints,
        record: (links: ReturnType<typeof link>[], sitemapMode = true, checkpoint = async () => { checkpoints++; }) =>
            recordInternalLinks(admin, { ...scope, links, sitemapMode, checkpoint, depth: 2, snapshot: { id: 'snapshot', site_page_id: 'source' } }),
    };
}

function expectedRow(group: ReturnType<typeof link>) {
    return {
        organization_id: 'org', client_id: 'client', run_id: 'run',
        source_snapshot_id: 'snapshot', source_page_id: 'source', destination_raw_url: group.raw,
        destination_normalized_url: group.normalized, destination_page_id: group.normalized,
        anchor_text: group.anchor.slice(0, 2000), nofollow: group.nofollow, occurrence_count: group.count,
    };
}

test('56 groups to 40 destinations use bounded ensures and one ordered bulk write in sitemap mode', async () => {
    const fake = fakeAdmin();
    const links = Array.from({ length: 56 }, (_, index) => link(index % 40, `anchor ${index}`));
    await fake.record(links);
    assert.deepEqual(fake.events.filter(([event]) => event === 'ensure').map(([, raw]) => raw),
        Array.from({ length: 40 }, (_, index) => url(index)));
    assert.equal(fake.events.some(([event]) => event === 'enqueue'), false);
    assert.equal(fake.peak(), 6);
    assert.deepEqual(fake.writes, [links.map(expectedRow)]);
    assert.equal(fake.checkpoints(), 8);
});

test('keeps separate anchors, the last colliding row, and first-occurrence queue order', async () => {
    const fake = fakeAdmin();
    const prefix = 'a'.repeat(2000);
    const first = link(1, prefix + 'x');
    const second = link(2);
    const third = link(1, 'other');
    const last = { ...link(1, prefix + 'y', url(1) + '#last'), count: 5 };
    await fake.record([first, second, third, last], false);
    assert.deepEqual(fake.events, [
        ['ensure', last.raw], ['ensure', second.raw], ['ensured', last.raw], ['ensured', second.raw],
        ['enqueue', first.raw], ['enqueue', second.raw],
    ]);
    assert.deepEqual(fake.writes, [[second, third, last].map(expectedRow)]);
});

test('checkpoints each write chunk and propagates lease loss before writing', async () => {
    const links = Array.from({ length: 101 }, (_, index) => link(1, `anchor ${index}`));
    const fake = fakeAdmin();
    await fake.record(links);
    assert.deepEqual(fake.writes, [links.slice(0, 100).map(expectedRow), links.slice(100).map(expectedRow)]);
    assert.equal(fake.checkpoints(), 3);

    const expired = fakeAdmin();
    let checks = 0;
    await assert.rejects(expired.record(links, true, async () => {
        if (++checks === 2) throw new Error('Crawl worker lease expired');
    }), /Crawl worker lease expired/);
    assert.deepEqual(expired.writes, []);
});

test('failed ensures and enqueues exclude only their destinations and summarize the failures', async t => {
    const log = t.mock.method(console, 'error', () => {});
    const fake = fakeAdmin({ ensureFailure: url(1), enqueueFailure: url(2) });
    const links = [link(1), link(2), link(3), link(1, 'other')];
    await fake.record(links, false);
    assert.deepEqual(fake.events.filter(([event]) => event === 'enqueue'), [['enqueue', url(2)], ['enqueue', url(3)]]);
    assert.deepEqual(fake.writes, [[expectedRow(links[2])]]);
    assert.equal(log.mock.callCount(), 2);
    assert.deepEqual(log.mock.calls[0].arguments, ['[site-crawl] link observation failed']);
    assert.equal(fake.summaries.length, 1);
    assert.equal(fake.summaries[0].error_summary, 'Some internal-link observations could not be stored');
    assert.ok(Number.isFinite(Date.parse(String(fake.summaries[0].updated_at))));
});

test('bulk failures retry each row and only summarize permanent failures', async t => {
    const log = t.mock.method(console, 'error', () => {});
    const links = [link(1), link(2), link(3)];
    const rows = links.map(expectedRow);
    const permanent = fakeAdmin({ bulkFailure: 'return', rowFailure: url(2) });
    await permanent.record(links);
    assert.deepEqual(permanent.writes, [rows, ...rows]);
    assert.equal(permanent.summaries.length, 1);
    assert.equal(log.mock.callCount(), 1);

    const recovered = fakeAdmin({ bulkFailure: 'throw' });
    await recovered.record(links);
    assert.deepEqual(recovered.writes, [rows, ...rows]);
    assert.deepEqual(recovered.summaries, []);
    assert.equal(log.mock.callCount(), 1);
});
