import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoogleAccess } from '../onboarding/google-access';
import { planAutoTicks, type AutoTickItem } from './auto-tick';

const disconnected: GoogleAccess = { gsc: 'not-connected', ga4: 'not-connected', gtm: 'connected' };
const connected: GoogleAccess = { ...disconnected, gsc: 'connected', ga4: 'connected' };
const item = (title: string, fields: Partial<AutoTickItem> = {}): AutoTickItem => ({
    id: 'item', title, templateKey: null, status: 'todo', taskId: null, ...fields,
});

test('matches the analytics key first and requires the exact legacy titles', () => {
    const items = [
        item('Connect Google Search Console', { id: 'key', templateKey: 'access.analytics' }),
        item('  CONNECT Ga4 and Search Console ', { id: 'combined' }),
        item(' connect google search console ', { id: 'gsc' }),
        item('Connect Google Analytics 4', { id: 'ga4' }),
        item('Connect Google Analytics 4 for our clients', { id: 'substring' }),
        item('Connect Google Tag Manager', { id: 'gtm' }),
    ];
    for (const [access, expected] of [
        [disconnected, []],
        [{ ...connected, ga4: 'pick' }, ['gsc']],
        [{ ...connected, gsc: 'needs-reconnect' }, ['ga4']],
        [connected, ['key', 'combined', 'gsc', 'ga4']],
    ] as const) {
        assert.deepEqual(planAutoTicks({ access, items }).tick.map(tick => tick.itemId), expected);
    }
    assert.deepEqual(planAutoTicks({ access: connected, items }).tick, [
        { itemId: 'key', previousStatus: 'todo', source: 'gsc+ga4', match: 'template_key' },
        { itemId: 'combined', previousStatus: 'todo', source: 'gsc+ga4', match: 'legacy_title' },
        { itemId: 'gsc', previousStatus: 'todo', source: 'gsc', match: 'legacy_title' },
        { itemId: 'ga4', previousStatus: 'todo', source: 'ga4', match: 'legacy_title' },
    ]);
});

test('only ticks unlinked todos and never reopens or re-ticks a completed item', () => {
    const title = 'Connect Google Analytics 4';
    const items = [
        item(title, { id: 'linked', taskId: 'task' }),
        item(title, { id: 'open' }),
        item(title, { id: 'done', status: 'done' }),
        item(title, { id: 'ignored', status: 'ignored' }),
    ];
    const result = planAutoTicks({ access: connected, items });
    assert.deepEqual(result.skippedLinked, [{ itemId: 'linked', title }]);
    assert.deepEqual(result.tick.map(tick => tick.itemId), ['open']);
    const next = items.map(row => row.id === 'open' ? { ...row, status: 'done' as const } : row);
    assert.deepEqual(planAutoTicks({ access: connected, items: next }).tick, []);
    assert.deepEqual(planAutoTicks({ access: disconnected, items: next }).tick, []);
});
