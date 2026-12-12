import { matchingWork, deliveryProgress } from './work';
import assert from 'node:assert/strict';
import test from 'node:test';
import { activeExperience, dashboardExperience } from './experience';
import { dashboardWorkload } from './workload';
import type { Task, Deliverable } from '../types';

const id = 'a0000000-1234-abcd-1234-012345678901';
const env = { SEO_OPS_PREVIEW: 'true', SEO_OPS_PREVIEW_ORGS: ' , ' + id.toUpperCase() + ' ' };

test('dashboard preview requires a matching organization and explicit enablement', () => {
    for (const input of [{}, { ...env, SEO_OPS_PREVIEW: '1' }, { ...env, SEO_OPS_PREVIEW_ORGS: '*' }]) {
        assert.equal(dashboardExperience(input, id), null);
    }
    assert.equal(dashboardExperience(env, null), null);
    const preview = dashboardExperience(env, id);
    assert.deepEqual(preview, { organizationId: id, cobalt: false });
    assert.equal(activeExperience(preview, id, '/dashboard'), preview);
    for (const path of ['/tasks', '/deliverables', '/agency', '/workspace', '/workspace/shopify']) {
        assert.equal(activeExperience(preview, id, path), preview);
        assert.equal(activeExperience(preview, 'other', path), null);
    }
    for (const path of ['/tasks/setup', '/deliverables-extra', '/workspace-extra', '/workspace/shopify/setup', '/portal']) {
        assert.equal(activeExperience(preview, id, path), null);
    }
    assert.equal(activeExperience(preview, 'other', '/dashboard'), null);
    assert.equal(dashboardExperience({ ...env, SEO_OPS_COBALT_ORGS: id }, id)?.cobalt, true);
});

test('workload spans local calendar boundaries and ignores completed and undated deadlines', () => {
    const tasks = [
        { status: 'done', dueDate: '2026-12-30' },
        { status: 'in_progress', dueDate: '2026-12-30' },
        { status: 'todo', dueDate: '2027-01-05' },
        { status: 'todo', dueDate: '2027-01-06' },
        { status: 'todo', dueDate: '2026-12-29' },
        { status: 'todo' },
    ] as Task[];
    const items = ['Approved', 'Published', 'Pending', 'Review', 'In Progress'].map((status) => ({
        status,
    })) as Deliverable[];
    const w = dashboardWorkload(tasks, items, '2026-12-30');
    assert.deepEqual(
        w.dates.map((d) => d.tasks.length),
        [1, 0, 0, 0, 0, 0, 1],
    );
    assert.deepEqual([w.overdue, w.undated, w.done, w.started, w.todo], [1, 1, 1, 1, 4]);
    assert.deepEqual([w.delivered, w.pending, w.underway], [2, 1, 2]);
});

test('related work uses the deliverable ID and searches within that scope', () => {
    const tasks = [
        { title: 'Review', clientName: 'Acme', deliverableId: 'd1', tags: ['Local SEO'] },
        { title: 'Review', clientName: 'Acme', deliverableId: 'd2' },
        { title: 'Independent' },
    ] as Task[];
    for (const term of ['', 'review', ' ACME ', 'seo']) {
        assert.deepEqual(matchingWork(tasks, 'd1', term), [tasks[0]]);
    }
    assert.deepEqual(matchingWork(tasks, null, 'review'), tasks.slice(0, 2));
    assert.deepEqual(matchingWork(tasks, 'd1', 'Independent'), []);
    assert.equal(deliveryProgress(0, null), null);
    assert.equal(deliveryProgress(0, 0), null);
    assert.equal(deliveryProgress(0, 5), 0);
    assert.equal(deliveryProgress(2, 3), 67);
    assert.equal(deliveryProgress(6, 5), 120);
});
