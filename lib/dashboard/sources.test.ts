import { analyticsOnly } from '../agency-dashboard/analytics-only';
import { dashboardWindow } from '../agency-dashboard/range';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClientIntegration } from '../types';
import type { Ga4CardView } from '../agency-dashboard/ga4';
import { analyticsStats, connection, measurementIssue, projectState, searchComparisonGap } from './sources';
import { assembleDashboard } from '../agency-dashboard/portfolio';
import { eventSummary } from './events';
import { kentinaOctoberFixture } from '../reports/gtm-events-fixture';
test('a partial, preliminary or short Search Console window is never reported as a click drop', () => {
    const asOf = '2026-03-28';
    function card(current: number | null, previous: number | null, incomplete = false) {
        const totals = (days: number) => ({ clicks: 50, impressions: 900, positionWeight: null, days });
        return assembleDashboard({
            asOf, range: '28d', window: dashboardWindow('28d', asOf),
            freshness: { latestDataDate: asOf, latestImportedAt: null, settling: false },
            clients: [{ id: 'c', name: 'Sample', property: 'sc-domain:example.test', domain: 'example.test',
                syncStatus: 'active', lastSyncedAt: null }],
            aggregates: current == null ? [] : [{ clientId: 'c', current: totals(current),
                previous: previous == null ? null : { ...totals(previous), clicks: 100 },
                series: [], queries: [], incomplete }],
        }).cards[0];
    }
    assert.equal(searchComparisonGap(card(28, 28)), null);
    assert.equal(card(20, 28).metrics.clicks.change! < 0, true, 'the raw totals alone look like a drop');
    assert.equal(searchComparisonGap(card(20, 28)), 'Partial coverage · 20 of 28 days');
    assert.equal(searchComparisonGap(card(28, 28, true)), 'Preliminary data');
    assert.equal(searchComparisonGap(card(28, 10)), 'Not enough history');
    assert.equal(searchComparisonGap(card(28, null)), 'Previous period unavailable');
    assert.equal(searchComparisonGap(card(null, null)), 'No Search Console measurements');
    assert.equal(searchComparisonGap(undefined), 'No Search Console measurements');
});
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
    assert.equal(
        projectState('basecamp', { accountConfigured: true, basecamp_sync_enabled: true }).tone,
        'warn',
    );
    assert.equal(
        projectState('basecamp', {
            accountConfigured: true,
            basecamp_sync_enabled: true,
            basecamp_project_id: 4,
        }).label,
        'Sync enabled',
    );
    assert.equal(projectState('semrush', { accountConfigured: false, projectId: '3' }).tone, 'warn');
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
});
test('Analytics compares each metric using its own observed days, including measured zeros', () => {
    for (const days of [7, 28]) {
        const zeros = Array<number>(days).fill(0);
        const full = {
            ...ga,
            metrics: { ...ga.metrics, keyEvents: { value: 0, previous: 0, change: 0 } },
            series: { ...ga.series, organicSessions: zeros, keyEvents: zeros },
        };
        const partial = { ...full, series: { ...full.series, organicSessions: [null, ...zeros.slice(1)] } };
        const [sessions, events] = analyticsStats(partial, days, full);
        assert.equal(sessions.status, `Partial comparison · current ${days - 1}/${days}, previous ${days}/${days} days`);
        assert.equal(sessions.delta, null);
        assert.equal(events.value, 0);
        assert.equal(events.delta, 0);
        assert.equal(events.status, null);
        assert.equal(analyticsStats(full, days)[1].status, 'Previous period unavailable');
        assert.match(analyticsStats(full, days, partial)[0].status!, /Partial comparison/);
    }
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

test('a saved project alone never implies configured task sync', () => {
    const fields = { basecamp_sync_enabled: true, basecamp_project_id: '202' };
    assert.equal(projectState('basecamp', fields).label, 'Unavailable');
    assert.equal(projectState('basecamp', { ...fields, accountConfigured: false }).tone, 'warn');
    assert.equal(
        projectState('basecamp', { ...fields, basecamp_sync_enabled: false, accountConfigured: false }).label,
        'Sync off',
    );
    assert.equal(
        projectState('basecamp', { ...fields, basecamp_project_id: ' ', accountConfigured: true }).label,
        'Select project',
    );
    assert.equal(
        projectState('semrush', { projectId: 'invalid', accountConfigured: true }).label,
        'Select project',
    );
});

test('Google status responses give service-specific recovery guidance without exposing credentials', async () => {
    const { toPublicIntegration } = await import('../integrations/public-integration');
    const status = (service: string, credentials: Record<string, unknown>) =>
        connection(
            toPublicIntegration({
                id: 'integration',
                organization_id: 'team',
                client_id: 'client',
                service,
                connected_at: '2026-10-01',
                sync_status: 'active',
                credentials: { ...credentials, refresh_token: 'private-token' },
            }),
        );
    assert.match(status('gsc', {}).hint!, /verified site/);
    assert.match(status('ga4', { property_id: '123', granted_scopes: [] }).hint!, /Grant Analytics/);
    assert.match(status('gtm', {}).hint!, /container/);
    for (const row of [
        status('gsc', { site_url: 'sc-domain:example.test' }),
        status('gtm', { container_id: '3' }),
        status('ga4', { property_id: '123' }),
    ]) {
        assert.equal(row.tone, 'good');
        assert.doesNotMatch(JSON.stringify(row), /private-token/);
    }
});
