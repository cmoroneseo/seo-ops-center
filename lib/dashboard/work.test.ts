import test from 'node:test';
import assert from 'node:assert/strict';
import { taskClientIndex, clientSectionHref, clientShortcuts } from './work';

test('client Delivery shortcuts open Content and every other section for the same client', () => {
    const links = clientShortcuts('c/1', true, 7);
    const href = (label: string) => links.find(l => l.label === label)?.href;
    assert.deepEqual(links.map(l => l.label), ['Overview', 'Performance', 'Keyword rankings', 'Roadmap',
        'SEO Tests', 'Tasks', 'Deliverables', 'Content', 'Integrations']);
    assert.equal(href('SEO Tests'), '/workspace/c%2F1?tab=changes');
    assert.equal(href('Content'), '/workspace/c%2F1?tab=overview&studio=planner&days=7');
    assert.equal(href('Deliverables'), '/workspace/c%2F1?tab=deliverables');
    assert.equal(href('Integrations'), '/workspace/c%2F1?tab=overview&source=connections&days=7');
    assert.ok(links.every(l => l.href.startsWith('/workspace/c%2F1?')));
    assert.equal(clientShortcuts('c', false, 28).find(l => l.label === 'SEO plan')?.href, '/workspace/c?tab=campaign');
    assert.equal(clientShortcuts('c', false, 28).find(l => l.label === 'Content')?.href, '/workspace/c?tab=overview&studio=planner');
});

test('client switches preserve the review period without carrying another client’s record', () => {
    assert.equal(
        clientSectionHref('a', 'audit', 7, 'a&b'),
        '/workspace/a?tab=overview&studio=audit&days=7&record=a%26b',
    );
    assert.equal(clientSectionHref('c/b', 'audit', 7), '/workspace/c%2Fb?tab=overview&studio=audit&days=7');
    assert.equal(clientSectionHref('c', undefined, 7), '/workspace/c?tab=overview&days=7');
    assert.equal(clientSectionHref('c', undefined, 28), '/workspace/c');
});

test('ambiguous and unavailable task filters never select all clients or the first matching name', () => {
    const resolve = (filter: string | null) =>
        taskClientIndex(['a', 'b', 'c'], ['b', 'Shop', 'Shop'], filter);
    assert.equal(resolve('b'), 1);
    assert.equal(resolve('Shop'), null);
    assert.equal(resolve('missing'), null);
    assert.equal(resolve(null), -1);
    assert.equal(taskClientIndex(['a'], ['Shop'], 'Shop'), 0);
});

import { testPreview } from './test-preview';
import { exampleBoard } from '../change-log/fixture';

test('SEO Tests prioritizes upcoming checks, then recent results without changing the full list', () => {
    const item = exampleBoard().items[0];
    const done = { ...item, id: 'done', nextCheckOn: null, headlineDays: 56 as const };
    const list = [done, { ...item, id: 'later', nextCheckOn: '2027-01-03' },
        { ...item, id: 'next', nextCheckOn: '2026-12-30' }];
    const summary = testPreview(list);
    assert.equal(summary.active, 2);
    assert.deepEqual(summary.preview.map(row => row.id), ['next','later','done']);
    assert.equal(list[0].id, 'done');
    assert.deepEqual(testPreview([]), { active: 0, preview: [] });
    assert.equal(testPreview([...list, done]).preview.length, 3);
});
