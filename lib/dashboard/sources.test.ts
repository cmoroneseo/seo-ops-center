import { analyticsOnly } from '../agency-dashboard/analytics-only';
import { dashboardWindow } from '../agency-dashboard/range';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClientIntegration } from '../types';
import type { Ga4CardView } from '../agency-dashboard/ga4';
import { analyticsStats, connection, measurementIssue, projectState } from './sources';
import { eventSummary } from './events';
import { evidenceLinks } from './workflow';
import { kentinaOctoberFixture } from '../reports/gtm-events-fixture';
test('integration state handles missing properties, expired grants and unsynced connections', () => {
    const row = { service: 'ga4', syncStatus: 'active' } as ClientIntegration;
    assert.equal(connection(row).synced, undefined);
    assert.equal(connection({ ...row, connectionHealth: 'reauth_required' }).tone, 'warn');
    assert.equal(connection({ ...row, service: 'gsc' }).label, 'Finish setup');
    assert.equal(connection({ ...row, needsPropertySetup: true }).tone, 'warn');
    assert.equal(connection({ ...row, syncStatus: 'error' }).tone, 'warn');
    assert.equal(connection().label, 'Not connected');
});
test('project settings do not imply a successful sync', () => {
    assert.equal(projectState('basecamp', { basecamp_sync_enabled: true }).tone, 'warn');
    assert.equal(
        projectState('basecamp', { basecamp_sync_enabled: true, basecamp_project_id: 4 }).label,
        'Sync enabled',
    );
    assert.equal(projectState('semrush', { accountConfigured: false, projectId: '3' }).tone, 'neutral');
    assert.equal(
        projectState('semrush', { accountConfigured: true, projectId: '3' }).label,
        'Project linked',
    );
    assert.equal(projectState('semrush', {}).label, 'Unavailable');
});
const ga = {
    mapped: true,
    unavailable: false,
    metrics: {
        organicSessions: { value: 100, previous: 80, change: 0.25 },
        keyEvents: { value: 0, previous: 20, change: -1 },
    },
    series: { organicSessions: [40, 60], keyEvents: [0, 0] },
    changeNote: null,
} as Ga4CardView;
test('a measured zero is distinct from incomplete coverage and does not imply organic attribution', () => {
    assert.equal(analyticsStats(ga, 2, ga)[1].delta, -100);
    assert.match(measurementIssue(ga, 2, ga)!, /All-channel key events 20 → 0/);
    assert.equal(measurementIssue({ ...ga, changeNote: 'Partial' }, 2, ga), undefined);
    assert.equal(
        measurementIssue({ ...ga, series: { ...ga.series, keyEvents: [null, 0] } }, 2, ga),
        undefined,
    );
    assert.equal(measurementIssue({ ...ga, unavailable: true }, 2, ga), undefined);
    assert.equal(measurementIssue(ga, 2), undefined);
    assert.equal(
        measurementIssue(ga, 2, { ...ga, series: { ...ga.series, keyEvents: [0, null] } }),
        undefined,
    );
    assert.equal(measurementIssue(ga, 7), undefined);
    assert.equal(
        measurementIssue(
            { ...ga, metrics: { ...ga.metrics, organicSessions: { value: 40, previous: 80, change: -0.5 } } },
            2,
            ga,
        ),
        undefined,
    );
    const links = evidenceLinks('a&b', ['ga4-key-events', 'search-window-7d']);
    assert.equal(links.analytics, '/workspace/a%26b?tab=overview&source=analytics&days=7');
    assert.equal(links.priority, undefined);
});
test('event summaries only use valid matching snapshots and identify saved event lists', () => {
    const snapshot = kentinaOctoberFixture();
    const doc = { version: 2, blocks: [{ id: 'x', type: 'gtm_events', props: { snapshot } }] } as const;
    const sections = { version: doc.version, blocks: [...doc.blocks] };
    assert.match(eventSummary(sections, snapshot.reportMonth)!, /5 of 7 active GTM tags/);
    assert.equal(eventSummary(sections, '2025-10'), null);
    snapshot.kpis.tagEvents.source = 'saved_list';
    assert.match(eventSummary(sections, snapshot.reportMonth)!, /Saved event list/);
    snapshot.capturedAt = 'invalid';
    assert.equal(eventSummary(sections, snapshot.reportMonth), null);
});

test('only active linked Analytics clients missing from the Search Console roster get extra cards', () => {
    const input = {
        links: ['both', 'archived', 'only'].map((clientId) => ({ clientId, property: 'properties/1' })),
        aggregate: { clients: [] },
        expectedPreviousDays: 7,
    };
    const range = dashboardWindow('7d', '2026-03-07');
    const extra = analyticsOnly(['only', 'both', 'other'], ['both'], range, input);
    assert.deepEqual(
        extra?.cards.map((c) => c.clientId),
        ['only'],
    );
    assert.equal(extra?.buckets.length, 7);
    assert.equal(extra?.cards[0].ga4?.mapped, true);
    assert.equal(extra?.cards[0].ga4?.metrics.sessions.value, null);
    assert.equal(analyticsOnly(['both'], ['both'], range, input), undefined);
    assert.equal(analyticsOnly(['only'], [], range, { ...input, links: null }), undefined);
});
