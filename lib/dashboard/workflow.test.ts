import test from 'node:test';
import assert from 'node:assert/strict';
import {
    auditDraft,
    linkedWork,
    evidenceLinks,
    priorityTags,
    prioritiesHref,
    reportLibraryHref,
} from './workflow';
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

test('task evidence preserves client, metric and window for both draft sources and legacy tags', () => {
    const seven = evidenceLinks('x&y', priorityTags('position', 7));
    assert.equal(seven.priority, '/dashboard?view=priorities&client=x%26y&days=7&signal=position');
    assert.equal(seven.recommendations, '/workspace/x%26y?tab=overview&studio=recommendations&days=7');
    for (const tags of [['priority-clicks'], priorityTags('clicks', 28)]) {
        assert.equal(evidenceLinks('a', tags).priority, prioritiesHref('a', 28, 'clicks'));
    }
    assert.equal(evidenceLinks('a', ['priority-other']).priority, undefined);
});

test('task links restore audit category and safely encode the selected brief', () => {
    const links = evidenceLinks('a', ['audit-metadata_coverage', 'brief-a&b']);
    assert.equal(links.audit, '/workspace/a?tab=overview&studio=audit&record=metadata_coverage');
    assert.equal(links.brief, '/workspace/a?tab=overview&studio=briefs&record=a%26b');
});

test('brief editor and queue honor a direct task link within the client before falling back to open work', () => {
    const tasks = [
        { id: 'old', clientId: 'a', tags: ['brief-z'], status: 'done' },
        { id: 'open', clientId: 'a', tags: ['brief-z'], status: 'todo' },
        { id: 'other', clientId: 'b', tags: [], status: 'todo' },
    ] as Task[];
    assert.equal(linkedWork(tasks, 'a', 'brief-z', 'old'), tasks[0]);
    assert.equal(linkedWork(tasks, 'a', 'brief-z', 'other'), tasks[1]);
    assert.equal(linkedWork(tasks, 'a', 'brief-z'), tasks[1]);
});
