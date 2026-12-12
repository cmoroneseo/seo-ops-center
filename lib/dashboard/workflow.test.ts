import test from 'node:test';
import assert from 'node:assert/strict';
import { auditDraft, linkedWork, prioritiesHref, reportLibraryHref } from './workflow';
import type { Task } from '../types';

test('audit drafts carry the category, limited evidence and validation step', () => {
    const draft = auditDraft('a', {
        key: 'links',
        label: 'Links',
        deductions: Array.from({ length: 8 }, (_, i) => ({ url: '/page-' + i, reasons: ['Broken link'] })),
    });
    assert.deepEqual(draft.tags, ['audit-links']);
    assert.match(draft.description, /8 affected URLs/);
    assert.match(draft.description, /page-4 — Broken link/);
    assert.doesNotMatch(draft.description, /page-5/);
    assert.match(draft.description, /new crawl/);
});

test('task links prefer open work within the current client and category', () => {
    const tasks = [
        { clientId: 'b', tags: ['audit-links'], status: 'todo' },
        { clientId: 'a', tags: ['audit-links'], status: 'done' },
        { clientId: 'a', tags: ['audit-links'], status: 'in_progress' },
    ] as Task[];
    assert.equal(linkedWork(tasks, 'a', 'audit-links'), tasks[2]);
    assert.equal(linkedWork(tasks.slice(0, 2), 'a', 'audit-links'), tasks[1]);
    assert.equal(linkedWork(tasks, 'a', 'audit-other'), undefined);
});

test('context links preserve the matching signal, date range and report client', () => {
    assert.equal(
        prioritiesHref('a&b', 7, 'position'),
        '/dashboard?view=priorities&client=a%26b&days=7&signal=position',
    );
    assert.equal(reportLibraryHref('a&b'), '/reports?builder=1&client=a%26b');
});
