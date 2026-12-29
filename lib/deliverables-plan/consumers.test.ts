import assert from 'node:assert/strict';
import test from 'node:test';
import { setupHoursStatus, type ClientSetupScope } from '../client-setup';
import { deliveryReport } from '../dashboard/delivery-pilot';
import { buildFulfillmentCells, commitmentExpected, isLegacyCommitment } from '../deliverables/fulfillment-cells';
import { clientScopeLabel } from '../hour-format';
import { buildCloseBoard, type CloseRaw } from '../reports/close-board';
import { planHourLabel, planHoursNarrative, scheduleHoursNote } from '../seo-plan/overview';
import { retainerWarnings } from '../toasts/retainer-alerts';
import { projectWorkspaceCanvas } from '../workspace-canvas/project';
import { buildClientOverviewSummaries } from '../workspace/client-overview-summary';
import { shouldGenerateLegacyDeliverable } from './legacy';

const scope: ClientSetupScope = {
    mode: 'deliverables', version: 1, contentPieces: 0, gbp: false, gbpUsesSeoHours: false, listings: false,
    onboardingBudget: 'separate', hoursMode: 'committed',
    deliverables: [{ id: 'a', type: 'articles', quantity: 2, cadence: 'monthly' }],
};
const month = '2026-09';
const active = { status: 'Active' as const, launchDate: '2026-01-01', seoHours: 10, month };

test('deliverables always have a non-hourly status and narrative, including before launch', () => {
    for (const status of ['Active', 'Onboarding']) {
        const input = { ...active, status, scopeMode: scope.mode, seoHours: 0 };
        assert.deepEqual(setupHoursStatus(scope, status, active.launchDate, 8, 5, month), {
            status: 'Deliverables', severity: 'ok', reason: 'Measured by promised deliverables, not monthly hours.', pct: null,
        });
        assert.equal(clientScopeLabel({ setupScope: scope, seoHours: 0 }), 'Deliverables');
        assert.equal(planHourLabel(input), 'Deliverables');
        assert.equal(planHoursNarrative(input), 'deliverables');
        assert.match(scheduleHoursNote(planHoursNarrative(input), 0, 0, 1), /deliverables/i);
    }
    for (const mode of ['monthly', 'custom'] as const) {
        const label = mode === 'custom' ? 'Custom scope' : '10h/mo';
        assert.equal(clientScopeLabel({ setupScope: { mode }, seoHours: 10 }), label);
        assert.equal(planHourLabel({ ...active, scopeMode: mode }), label);
        assert.equal(planHoursNarrative({ ...active, scopeMode: mode }), mode);
        assert.equal(setupHoursStatus({ ...scope, mode }, 'Active', active.launchDate, 8, 5, month).status,
            mode === 'custom' ? 'Tracked' : 'Over');
    }
});

test('canvas and summary ignore stale quotas and campaign budgets for deliverables', () => {
    const client = { ...active, id: 'a', setupScope: scope, engagementModel: 'Campaign' as const,
        retainerMonthlyHours: 10, campaignConfig: { totalHours: 100 } };
    const today = '2026-10-05';
    const { hours } = projectWorkspaceCanvas({
        month, today, availableThrough: '2026-10-01', client,
        tasks: { ok: true, value: [] }, plan: { ok: true, value: { items: [] } },
        monthHours: { ok: true, value: 0 }, campaignHours: { skipped: true },
        deliverables: { ok: true, value: [] }, approvals: { ok: true, value: [] },
        search: { ok: true, coverage: 'none' },
    });
    assert.equal(hours.kind, 'deliverables');
    assert.equal(hours.gauge.mode, 'none');
    assert.equal(hours.gauge.budget, null);
    assert.equal(hours.monthLogged, null);
    assert.equal(hours.status, 'Deliverables');
    const summaries = buildClientOverviewSummaries([client], {
        today, daysLeft: 0, tasks: [], cells: [], hoursByClient: { a: 15 }, campaignClientIds: [], marketingClientIds: [],
    });
    assert.equal(summaries.a.hoursSeverity, 'ok');
});

test('only monthly retainers warn even with stale hours on a deliverables client', () => {
    const client = { ...active, name: 'Client', customScope: false };
    const warnings = retainerWarnings([
        { ...client, id: 'monthly' }, { ...client, id: 'custom', customScope: true },
        { ...client, id: 'plan', deliverablesScope: true },
    ], { monthly: 8, custom: 8, plan: 8 }, month);
    assert.deepEqual(warnings.map(row => row.clientId), ['monthly']);
});

test('close board labels cards and waiting rows without a deliverables ratio', () => {
    const ids = ['monthly', 'custom', 'deliverables'] as const;
    const raw: CloseRaw = {
        month, now: new Date('2026-10-12T18:00:00Z'), role: 'member',
        clients: ids.map(id => ({ id, name: id, domain: null, accountManagerId: null,
            accountManagerName: null, seoHours: 10, setupScope: { mode: id } })),
        reports: [], reviews: [], integrations: [], completedTaskClientIds: [], deliverables: [],
        metrics: [], gscDays: [], gscFacts: [], recipientClientIds: [],
        hours: ids.map(clientId => ({ clientId, hours: 5 })),
    };
    assert.equal(buildCloseBoard(raw).noSearchConsole.find(c => c.clientId === 'deliverables')?.hoursLabel, 'Deliverables');
    raw.integrations = ids.map(clientId => ({ clientId, service: 'gsc', syncStatus: 'active', lastSyncedAt: null, siteUrl: 'sc-domain:test.example' }));
    raw.reports = ids.map(clientId => ({ clientId, id: clientId, kind: 'monthly', title: 'Report', status: 'draft',
        executiveSummary: '', recommendations: '', sections: null, updatedAt: '2026-10-01T00:00:00Z' }));
    const cards = Object.values(buildCloseBoard(raw).columns).flat();
    for (const id of ids) {
        const card = cards.find(row => row.clientId === id);
        assert.equal(card?.hoursLabel, id === 'deliverables' ? 'Deliverables' : '5 / 10h');
        assert.equal(card?.hoursRatio, id === 'deliverables' ? null : 0.5);
    }
});

test('the cron skips marked lines and all commitments of a deliverables client', () => {
    const row = { clients: { status: 'active', setup_scope: { mode: 'monthly' } }, cadence: 'monthly', title: 'Articles' };
    assert.equal(shouldGenerateLegacyDeliverable(row), true);
    assert.equal(shouldGenerateLegacyDeliverable({ ...row, clients: { status: 'active', setup_scope: null } }), true);
    assert.equal(shouldGenerateLegacyDeliverable({ ...row, clients: { status: 'active', setup_scope: { mode: 'custom' } } }), true);
    assert.equal(shouldGenerateLegacyDeliverable({ ...row, clients: { status: 'active', setup_scope: scope } }), false);
    assert.equal(shouldGenerateLegacyDeliverable({ ...row, custom_fields: { deliverablesPlan: true } }), false);
    assert.equal(shouldGenerateLegacyDeliverable({ ...row, clients: { status: 'onboarding' } }), false);
    assert.equal(shouldGenerateLegacyDeliverable({ ...row, title: 'SEO Hours' }), false);
    assert.equal(shouldGenerateLegacyDeliverable({ ...row, cadence: 'quarterly' }), false);
});

test('legacy fulfillment excludes marked promises at every cadence and retains existing work', () => {
    const customFields = { deliverablesPlan: true };
    const base = { id: 'a', clientId: 'client', type: 'Content' as const, expected: 2 };
    const marked = { ...base, id: 'b', customFields };
    assert.deepEqual(buildFulfillmentCells([marked], []), []);
    assert.equal(buildFulfillmentCells([base, marked], [])[0].promised, 2);
    for (const cadence of ['monthly', 'quarterly', 'one_time'] as const) {
        const cm = { isActive: true, startsOn: '2026-09-01', quantityPerMonth: 2, totalQuantity: 3, cadence };
        assert.equal(isLegacyCommitment({ ...cm, customFields }), false);
        assert.equal(isLegacyCommitment(cm), true);
        assert.equal(commitmentExpected(cm, month), { monthly: 2, quarterly: 0, one_time: 3 }[cadence]);
        const report = deliveryReport('client', month, '2026-09-02', [{
            ...base, cadence, title: 'Articles', starts_on: cm.startsOn, ends_on: null, is_active: true,
            total_quantity: 3, quantity_per_month: 2, custom_fields: customFields,
        }], [], []);
        assert.deepEqual(report.commitments, []);
        assert.deepEqual(report.cells, []);
    }
});
