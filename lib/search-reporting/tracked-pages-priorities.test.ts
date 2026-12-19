import assert from 'node:assert/strict';
import test from 'node:test';
import { dateOffset } from '../gsc/history';
import type { SearchQuery, SearchReportingAdmin } from './load';
import { loadTrackedPagePriorities } from './tracked-pages-priorities';

const now = new Date('2026-12-15T18:00:00Z');

function fixture() {
    const pages = ['flat', 'low-ctr', 'win', 'sparse', 'young'].map(title => ({
        client_id: 'one', page_key: 'example.com/' + title, title, tracking_mode: 'launch',
        launch_date: title === 'young' ? '2026-12-04' : '2026-12-01', page_type: 'Other',
        clients: { domain: 'example.com', organization_id: 'our-org', status: 'active' },
    }));
    const days = Array.from({ length: 14 }, (_, i) => ({
        id: 'd' + i, client_id: 'one', property: 'sc-domain:example.com', data_date: dateOffset('2026-12-01', i),
        search_type: 'web', organization_id: 'our-org',
    }));
    const rows: Record<string, Record<string, unknown>[]> = {
        client_tracked_pages: [
            ...pages,
            { ...pages[0], title: 'foreign', client_id: 'other', clients: { ...pages[0].clients, organization_id: 'other-org' } },
        ],
        client_integrations: [{ client_id: 'one', organization_id: 'our-org', site_url: 'sc-domain:example.com', service: 'gsc', sync_status: 'active' }],
        gsc_history_days: [...days, { ...days[0], id: 'old', property: 'sc-domain:old.example.com' },
            { ...days[0], id: 'late', data_date: '2026-12-15' }, { ...days[1], id: 'partial', is_incomplete: true }],
        gsc_history_facts: days.flatMap(({ id }, i) => pages.map(page => ({
            grain: 'page', day_id: id, page: 'https://' + page.page_key, position: 5,
            impressions: page.title === 'sparse' ? 1 : 100,
            clicks: page.title === 'low-ctr' || page.title === 'sparse' ? 0 : page.title === 'win' && i >= 7 ? 8 : 4,
        }))),
    };
    const reads: string[] = [];
    const dayIds: unknown[] = [];
    const admin: SearchReportingAdmin = {
        from(table) {
            reads.push(table);
            return { select() {
                let result = rows[table];
                const query: SearchQuery = {
                    eq(key, value) {
                        result = result.filter(row => key.split('.').reduce<unknown>((obj, k) => (obj as Record<string, unknown>)[k], row) === value);
                        return query;
                    },
                    in(key, values) {
                        if (key === 'day_id') dayIds.push(...values);
                        if (key === 'client_id') assert.deepEqual(values, ['one']);
                        result = result.filter(row => values.includes(row[key]));
                        return query;
                    },
                    gte(key, value) { result = result.filter(row => String(row[key]) >= String(value)); return query; },
                    lte(key, value) { result = result.filter(row => String(row[key]) <= String(value)); return query; },
                    order() { return query; },
                    async range(from, to) { return { data: result.slice(from, to + 1), error: null }; },
                    async maybeSingle() { throw Error('unexpected per-client query'); },
                };
                return query;
            } };
        },
    };
    return { admin, rows, reads, dayIds };
}

test('one scoped inventory and two seven-day fact chunks cover all pages, excluding stale properties and unfinished days', async () => {
    const { admin, reads, dayIds } = fixture();
    const items = await loadTrackedPagePriorities('our-org', now, admin);
    assert.deepEqual(items.map(item => [item.clientId, item.title, item.verdict, item.checkpoint]), [
        ['one', 'flat', 'Flat', 14], ['one', 'low-ctr', 'Needs CTR fix', 14],
    ]);
    assert.ok(items.every(item => item.reason.length));
    assert.equal(reads.filter(table => table === 'gsc_history_facts').length, 2);
    assert.deepEqual(dayIds, Array.from({ length: 14 }, (_, i) => 'd' + i));
});

test('without any completed checkpoint the agency read stops before integrations and history', async () => {
    const { admin, reads } = fixture();
    assert.deepEqual(await loadTrackedPagePriorities('our-org', new Date('2026-12-08T18:00:00Z'), admin), []);
    assert.deepEqual(reads, ['client_tracked_pages']);
});
