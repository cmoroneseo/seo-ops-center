import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { createRoot } from 'react-dom/client';
import React, { act, createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Delivery } from '../../components/approved/Delivery';
import { PromisedDeliverables } from '../../components/approved/PromisedDeliverables';
import { WorkspaceDeliverablesTab } from '../../components/deliverables/ClientDeliverablesTab';
import { ExecutionWorkspace } from '../../components/marketing-plan/ExecutionWorkspace';
import { OrganizationContext } from '../../components/providers/organization-provider';
import { SetupPlanChoices } from '../../components/workspace/AddClientModal';
import { ClientSetupScopeCard } from '../../components/workspace/ClientSetupScopeCard';
import { ClientTable } from '../../components/workspace/ClientTable';
import { DeliverablesLinesEditor } from '../../components/workspace/DeliverablesLinesEditor';
import { EditClientPanel } from '../../components/workspace/EditClientPanel';
import { MonthlyPlannerCard } from '../../components/workspace/MonthlyPlannerCard';
import { PlanningTable } from '../../components/workspace/PlanningTable';
import { WorkspaceHoursGauge } from '../../components/workspace/canvas/WorkspaceHoursGauge';
import { validateClientSetup, type ClientSetupScope } from '../client-setup';
import { clientStatusChip } from '../nav/staff-shell';
import { onboardingChecklist } from '../seo-plan/onboarding';
import { planSeedInserts } from '../seo-plan/plan-seed';
import { playbookCatalog } from '../seo-plan/playbook';
import { clientProjectToRow, rowToClientProject } from '../supabase/clients';
import { defaultSwitchBackContentPieces, editDeliverablesFields, initialDeliverableLines, newDeliverableLine, setupPlanFields, switchBackScopeFields } from './setup';
import { deliverableCadenceLabels, deliverableLineLabels, type DeliverablePlanLine } from './types';

Object.assign(globalThis, { React });
const noop = () => {};
const monthly: ClientSetupScope = {
    version: 1, mode: 'monthly', hoursMode: 'committed', contentPieces: 4,
    gbp: true, gbpUsesSeoHours: true, listings: true, onboardingBudget: 'separate',
};
const lines: DeliverablePlanLine[] = [
    { id: 'pages', type: 'page_improvements', cadence: 'monthly', quantity: 3 },
    { id: 'checks', type: 'technical_checks', cadence: 'quarterly', quantity: 1 },
    { id: 'audit', type: 'other', cadence: 'one_time', quantity: 1, label: 'Link audit' },
];
const withGbp: DeliverablePlanLine[] = [...lines, { id: 'profile', type: 'gbp_upkeep', cadence: 'monthly', quantity: 1 }];
const plan = setupPlanFields({ ...monthly, mode: 'deliverables' }, 8, lines).scope;
const client = rowToClientProject({
    id: 'client', organization_id: 'org', name: 'Test client', status: 'active',
    launch_date: '2026-01-01', seo_hours: 0, setup_scope: plan,
});

function flag(t: TestContext, enabled: boolean) {
    const previous = process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED;
    t.after(() => {
        if (previous === undefined) delete process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED;
        else process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = previous;
    });
    process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = String(enabled);
}

function render(element: ReactElement) {
    return renderToStaticMarkup(h(OrganizationContext.Provider, {
        value: { organization: null, memberships: [], isLoading: false, setOrganization: noop },
    }, element));
}

function edit(setupScope: ClientSetupScope, seoHours = 0) {
    return render(h(EditClientPanel, { client: { ...client, setupScope, seoHours }, onClose: noop, onSaved: noop }));
}

test('flag off keeps both original setup options and hides switching', t => {
    flag(t, false);
    const choices = render(h(SetupPlanChoices, { value: 'monthly', onChange: noop }));
    assert.match(choices, /Monthly/);
    assert.match(choices, /Custom/);
    assert.doesNotMatch(choices, /Deliverables/);
    assert.doesNotMatch(edit(monthly), /Switch to Deliverables/);
    assert.match(edit(monthly), /Monthly SEO Hours/);
    assert.deepEqual(setupPlanFields(monthly, 7, lines), { seoHours: 7, scope: { ...monthly, targetDate: undefined } });
    const custom = { ...monthly, mode: 'custom' as const, targetDate: '2027-03-01' };
    assert.deepEqual(setupPlanFields(custom, 12, lines), {
        seoHours: 12, scope: { ...custom, contentPieces: 0, gbp: false, gbpUsesSeoHours: false, listings: false },
    });
});

test('enabled setup clears hidden fields, trims labels and validates every cadence', t => {
    flag(t, true);
    assert.match(render(h(SetupPlanChoices, { value: 'deliverables', onChange: noop })), /Deliverables/);
    const draft = { ...monthly, mode: 'deliverables' as const, targetDate: '2027-01-01', onboardingBudget: 'first_month' as const };
    const input = {
        requestId: 'id', organizationId: 'org', name: 'Test', website: '', accountManagerId: '',
        onboardingDate: '2026-01-01', launchDate: '',
        ...setupPlanFields(draft, 12, [{ ...lines[0], label: '  ' }, lines[1], { ...lines[2], label: ' Link audit ' }]),
    };
    assert.equal(input.seoHours, 0);
    assert.deepEqual(input.scope, {
        version: 1, mode: 'deliverables', hoursMode: 'allowance', onboardingBudget: 'separate',
        contentPieces: 0, gbp: false, gbpUsesSeoHours: false, listings: false, deliverables: lines,
    });
    assert.equal(validateClientSetup(input, '2026-02-01'), null);
    for (const invalid of [[], [{ ...lines[2], label: '  ' }], ...[0, 1.5, 1000, NaN].map(quantity => [{ ...lines[0], quantity }])]) {
        assert.ok(validateClientSetup({ ...input, ...setupPlanFields(draft, 0, invalid) }, '2026-02-01'));
        assert.ok('error' in editDeliverablesFields(client, invalid, true));
    }
});

test('Deliverables setup saves GBP from the lines for the onboarding checklist, seed and playbook', () => {
    for (const [draftLines, expected] of [[withGbp, true], [lines, false]] as const) {
        const { scope } = setupPlanFields({ ...monthly, mode: 'deliverables', gbp: !expected }, 8, draftLines);
        const savedScope = rowToClientProject(clientProjectToRow({ ...client, setupScope: scope })).setupScope;
        assert.ok(savedScope);
        assert.equal(savedScope.gbp, expected);
        assert.equal(savedScope.contentPieces, 0);
        const checklistScope = { gbp: savedScope.gbp };
        assert.equal(onboardingChecklist(checklistScope).some(item => item.templateKey === 'local.gbp'), expected);
        const seed = planSeedInserts({
            seed: 'onboarding', marketingPlanId: 'plan', organizationId: 'org', clientId: client.id, scope: checklistScope,
        });
        assert.equal(seed.some(item => item.template_key === 'local.gbp'), expected);
        const checklist = playbookCatalog([], checklistScope).find(section => section.id === 'checklist');
        assert.ok(checklist);
        assert.equal(checklist.groups.some(group => group.items.some(item => item.templateKey === 'local.gbp')), expected);
    }
});

test('GBP upkeep drafts leave Monthly and Custom payloads unchanged', () => {
    const withoutGbp = { ...monthly, gbp: false, gbpUsesSeoHours: false };
    assert.deepEqual(setupPlanFields(withoutGbp, 7, withGbp), {
        seoHours: 7, scope: { ...withoutGbp, targetDate: undefined },
    });
    const custom = { ...monthly, mode: 'custom' as const, targetDate: '2027-03-01' };
    assert.deepEqual(setupPlanFields(custom, 12, withGbp), {
        seoHours: 12, scope: { ...custom, contentPieces: 0, gbp: false, gbpUsesSeoHours: false, listings: false },
    });
});

test('editor offers the model options, unique IDs, required Other labels and line limits', () => {
    const [first] = initialDeliverableLines();
    assert.deepEqual(first, { id: first.id, type: 'articles', quantity: 1, cadence: 'monthly' });
    assert.ok(first.id);
    assert.notEqual(newDeliverableLine().id, first.id);
    const editor = render(h(DeliverablesLinesEditor, { lines: [lines[2]], onChange: noop }));
    for (const label of Object.values({ ...deliverableLineLabels, ...deliverableCadenceLabels })) assert.ok(editor.includes(label));
    assert.match(editor, /required=""[^>]*placeholder="Name this deliverable"/);
    assert.match(editor, /min="1" max="999" step="1"/);
    assert.doesNotMatch(editor, /Remove line/);
    const full = render(h(DeliverablesLinesEditor, { lines: Array.from({ length: 50 }, () => newDeliverableLine()), onChange: noop }));
    assert.match(full, /Remove line 50/);
    assert.match(full, /<button type="button" disabled=""/);
});

test('switching uses saved hours and seeds monthly content with one editable line', t => {
    flag(t, true);
    assert.match(edit(monthly), /Switch to Deliverables/);
    assert.doesNotMatch(edit(monthly, 5), /Switch to Deliverables/);
    const existing = { seoHours: 0, setupScope: monthly, launchDate: client.launchDate };
    const seed = initialDeliverableLines(monthly);
    assert.deepEqual(seed, [{ id: seed[0].id, type: 'articles', cadence: 'monthly', quantity: 4 }]);
    assert.ok('error' in editDeliverablesFields(existing, seed, false));
    assert.ok('error' in editDeliverablesFields({ ...existing, seoHours: 5 }, seed, true));
    const patch = editDeliverablesFields(existing, seed, true);
    assert.ok(!('error' in patch));
    const row = clientProjectToRow(patch);
    assert.equal(row.seo_hours, 0);
    assert.equal(row.blogs_due_per_month, 0);
    assert.equal(row.setup_scope?.mode, 'deliverables');
    assert.equal(row.setup_scope?.contentPieces, 0);
    assert.deepEqual(row.setup_scope?.deliverables, seed);
});

test('an onboarding date alone allows switching to Deliverables with GBP upkeep', t => {
    flag(t, true);
    const existing = {
        ...client, status: 'Onboarding' as const, launchDate: undefined, onboardingDate: '2026-01-01',
        setupScope: { ...monthly, gbp: false, gbpUsesSeoHours: false },
    };
    const panel = (candidate: typeof client) => render(h(EditClientPanel, { client: candidate, onClose: noop, onSaved: noop }));
    assert.match(panel(existing), /Switch to Deliverables/);
    assert.doesNotMatch(panel({ ...existing, onboardingDate: undefined }), /Switch to Deliverables/);
    assert.doesNotMatch(panel({ ...existing, setupScope: undefined }), /Switch to Deliverables/);
    const patch = editDeliverablesFields(existing, withGbp, true);
    assert.ok(!('error' in patch));
    assert.equal(patch.setupScope.mode, 'deliverables');
    assert.equal(patch.setupScope.gbp, true);
});

test('adding and removing GBP upkeep updates only the lines and GBP flag', () => {
    const scope = { ...plan, tier: 'custom' as const };
    const added = editDeliverablesFields({ ...client, setupScope: scope }, withGbp, true);
    assert.ok(!('error' in added));
    assert.deepEqual(added.setupScope, { ...scope, gbp: true, deliverables: withGbp });
    const removed = editDeliverablesFields({ ...client, setupScope: added.setupScope }, lines, true);
    assert.ok(!('error' in removed));
    assert.deepEqual(removed.setupScope, scope);
});

test('unchanged lines or a disabled editor preserve even a previously inconsistent saved GBP flag', () => {
    const saved = { ...plan, deliverables: withGbp, gbp: false };
    for (const [draft, enabled] of [[initialDeliverableLines(saved), true], [withGbp.slice(1), false]] as const) {
        const patch = editDeliverablesFields({ ...client, setupScope: saved }, draft, enabled);
        assert.ok(!('error' in patch));
        assert.equal(patch.setupScope, saved);
        assert.equal(saved.gbp, false);
    }
});

test('editing or removing a line preserves all surviving IDs and unrelated scope fields', t => {
    flag(t, true);
    const panel = edit(plan);
    assert.match(panel, /Add line/);
    assert.match(panel, /Link audit/);
    assert.doesNotMatch(panel, /Monthly SEO Hours|Blogs \/ Month|Content pieces \/ month|Switch to Deliverables/);
    const scope = { ...plan, tier: 'custom' as const };
    const saved = initialDeliverableLines(scope);
    const unchanged = editDeliverablesFields({ ...client, setupScope: scope }, saved, true);
    assert.deepEqual(unchanged, { seoHours: 0, blogsDuePerMonth: 0, setupScope: scope });
    const changed = [{ ...saved[1], quantity: 9, label: ' Check links ' }, saved[2]];
    const patch = editDeliverablesFields({ ...client, setupScope: scope }, changed, true);
    assert.ok(!('error' in patch));
    assert.deepEqual(patch.setupScope, { ...scope, deliverables: [{ ...lines[1], quantity: 9, label: 'Check links' }, lines[2]] });
    assert.deepEqual(scope.deliverables, lines);
});

test('flag off leaves an existing plan readable and ignores any draft replacement on save', t => {
    flag(t, false);
    const panel = edit(plan);
    assert.match(panel, /Link audit/);
    assert.doesNotMatch(panel, /Add line|Monthly SEO Hours|Blogs \/ Month|Content pieces \/ month|Switch to Deliverables/);
    const patch = editDeliverablesFields(client, [], false);
    assert.ok(!('error' in patch));
    assert.equal(patch.setupScope, client.setupScope);
    assert.equal(patch.setupScope.deliverables, client.setupScope?.deliverables);
    assert.equal(patch.seoHours, 0);
    assert.equal(patch.blogsDuePerMonth, 0);
});

test('read-only scope shows every title and quantity, including planned scope before launch', () => {
    for (const status of ['Active', 'Onboarding'] as const) {
        const html = render(h(ClientSetupScopeCard, { client: { ...client, status } }));
        for (const text of ['Deliverables engagement', 'Page improvements', '3 / month', 'Technical checks', '1 / quarter', 'Link audit', '1 one-time']) {
            assert.ok(html.includes(text), text);
        }
        if (status === 'Onboarding') assert.match(html, /Planned/);
        assert.doesNotMatch(html, /0h|monthly hours|<input|<select/);
    }
});

test('tables, planner and canvas have no hourly budget or variance for Deliverables', () => {
    const table = render(h(ClientTable, { clients: [client] }));
    assert.match(table, /<span[^>]*>Deliverables<\/span>/);
    for (const html of [
        table, render(h(PlanningTable, { clients: [client], plans: [] })),
        render(h(MonthlyPlannerCard, { client })),
        render(h(WorkspaceHoursGauge, { model: {
            kind: 'deliverables', label: 'Deliverables', status: 'Deliverables', detail: 'Agreed scope',
            monthLogged: null, monthUnavailable: false,
            gauge: { mode: 'none', logged: null, budget: null, ratio: null, arc: null, over: false },
        } })),
    ]) {
        assert.match(html, />Deliverables</);
        assert.doesNotMatch(html, />0h|>0<\/td>|0h \/ month|shortfall|underdelivering|h over budget/i);
    }
});

test('classic and v2 execution views never fall back to monthly capacity', () => {
    for (const variant of ['classic', 'v2'] as const) {
        const html = render(h(ExecutionWorkspace, {
            plan: { id: 'p', clientId: 'c', organizationId: 'o', title: 'Plan', steps: [], createdAt: '', updatedAt: '' },
            month: '2026-07', variant, hoursNarrative: 'deliverables', budget: 0, loggedHours: null,
            taskHours: {}, members: [], fullPlan: null, onAddExisting: noop, onMonthChange: noop,
            onSaveTask: async () => {}, onSchedule: async () => {}, onSaveGoal: async () => {}, onOpenTask: noop,
        }));
        assert.match(html, />Deliverables</);
        const visibleText = html.replace(/<[^>]*>/g, ' ');
        assert.doesNotMatch(visibleText, /Monthly capacity|0h|over budget|Custom scope|No budget set/);
    }
});

const custom: ClientSetupScope = { ...monthly, mode: 'custom', contentPieces: 0, gbp: false, gbpUsesSeoHours: false, listings: false };

function assertPromises(html: string) {
    for (const text of ['Page improvements', '3 / month', 'Technical checks', '1 / quarter', 'Link audit', '1 one-time']) {
        assert.ok(html.includes(text), text);
    }
}

test('workspace shows only the promised scope, retaining monthly controls for history fallback and other clients', () => {
    const tab = (setupScope: ClientSetupScope, historyRequested = false) =>
        render(h(WorkspaceDeliverablesTab, { client: { ...client, setupScope }, historyRequested }));
    const html = tab(plan);
    assertPromises(html);
    assert.match(html, /Deliverables plan tracks monthly, quarterly, and one-time/);
    assert.doesNotMatch(html, /Previous month|Loading deliverables|No deliverables for|Add Deliverable/);
    for (const fallback of [tab(plan, true), tab(monthly), tab(custom)]) {
        assert.match(fallback, /Previous month/);
        assert.doesNotMatch(fallback, /Link audit/);
    }
});

test('sidebar chips label only saved Deliverables scopes as Deliverables', () => {
    assert.equal(clientStatusChip(client), 'Deliverables · Active');
    assert.equal(clientStatusChip({ ...client, setupScope: monthly }), 'Retainer · Active');
    assert.equal(clientStatusChip({ ...client, setupScope: custom, engagementModel: 'Campaign' }), 'Campaign · Active');
    assert.equal(clientStatusChip({ engagementModel: 'Retainer', status: 'Paused' }), 'Retainer · Paused');
});

test('approved review and delivery show promises without an empty monthly schedule', () => {
    const router = { back: noop, forward: noop, push: noop, replace: noop, refresh: noop, hmrRefresh: noop, prefetch: noop };
    const delivery = (clients: typeof client[]) => render(h(AppRouterContext.Provider, { value: router },
        h(Delivery, { clients, items: [], month: 'December 2026', manage: noop, open: noop })));
    for (const html of [render(h(PromisedDeliverables, { scope: plan })), delivery([client])]) {
        assertPromises(html);
        assert.match(html, /Promised deliverables/);
        assert.doesNotMatch(html, /No scheduled deliverables|Fulfillment matrix|0h/);
    }
    for (const setupScope of [monthly, custom]) {
        assert.equal(render(h(PromisedDeliverables, { scope: setupScope })), '');
        const other = { ...client, id: 'other', setupScope };
        assert.match(delivery([other]), /No scheduled deliverables for this month/);
        const mixed = delivery([client, other]);
        assertPromises(mixed);
        assert.match(mixed, /Fulfillment matrix/);
    }
});

test('edit drawer clears floating controls and only widens for Deliverables', t => {
    flag(t, true);
    const panel = edit(plan);
    assert.match(panel, /z-\[60\]/);
    assert.match(panel, /z-\[70\][^"]*max-w-xl/);
    assert.match(panel, /Switch to Monthly or Custom/);
    for (const scope of [monthly, custom]) {
        assert.match(edit(scope), /max-w-sm/);
        assert.doesNotMatch(edit(scope), /Switch to Monthly or Custom/);
    }
    process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED = 'false';
    assert.doesNotMatch(edit(plan), /Switch to Monthly or Custom/);
});

test('switch-back content pieces sum only Articles across all cadences', () => {
    const articles = newDeliverableLine(2);
    assert.equal(defaultSwitchBackContentPieces(lines), 0);
    assert.equal(defaultSwitchBackContentPieces([...lines, articles]), 2);
    assert.equal(defaultSwitchBackContentPieces([...lines, articles, { ...newDeliverableLine(3), cadence: 'quarterly' }]), 5);
});

test('switching back validates both targets, confirmation, service minimums, flag and current scope', () => {
    for (const mode of ['monthly', 'custom'] as const) {
        const input = { mode, seoHours: 4, contentPieces: 2, confirmed: true };
        for (const invalid of [
            { confirmed: false }, { confirmed: undefined }, { mode: 'deliverables' },
            ...[-1, 10000, NaN, Infinity].map(seoHours => ({ seoHours })),
            ...[-1, 1.5, 1000, NaN, Infinity].map(contentPieces => ({ contentPieces })),
        ]) {
            assert.ok('error' in switchBackScopeFields(client, { ...input, ...invalid } as typeof input, true));
        }
        assert.ok('error' in switchBackScopeFields(client, input, false));
        for (const setupScope of [monthly, custom, undefined]) {
            assert.ok('error' in switchBackScopeFields({ setupScope }, input, true));
        }
        const empty = switchBackScopeFields(client, { ...input, seoHours: 0, contentPieces: 0 }, true);
        assert.equal('error' in empty, mode === 'monthly');
    }
});

test('confirmed switches produce complete client updates and leave plan history to migration 192', () => {
    for (const [mode, seoHours, contentPieces] of [
        ['monthly', 0, 999], ['monthly', 2.5, 0], ['custom', 12, 4],
    ] as const) {
        const saved = { ...plan, tier: 'custom' as const, deliverables: withGbp, gbp: true };
        const patch = switchBackScopeFields({ setupScope: saved }, { mode, seoHours, contentPieces, confirmed: true }, true);
        assert.ok(!('error' in patch));
        const row = clientProjectToRow({ ...client, ...patch });
        assert.equal(row.engagement_model, mode === 'monthly' ? 'Retainer' : 'Campaign');
        assert.equal(row.seo_hours, seoHours);
        assert.equal(row.blogs_due_per_month, 0);
        assert.deepEqual(row.setup_scope, {
            version: 1, mode, hoursMode: 'committed', onboardingBudget: 'separate',
            contentPieces: mode === 'monthly' ? contentPieces : 0,
            gbp: false, gbpUsesSeoHours: false, listings: false,
        });
        assert.equal(validateClientSetup({
            requestId: 'id', organizationId: 'org', name: 'Test', website: '', accountManagerId: '',
            onboardingDate: '2026-01-01', launchDate: '', seoHours, scope: patch.setupScope,
        }, '2026-02-01'), null);
        assert.equal(saved.deliverables, withGbp);
    }
});

function mount(t: TestContext) {
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://example.test/' });
    const { window } = dom;
    Object.assign(globalThis, {
        window, document: window.document, HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement,
        CustomEvent: window.CustomEvent, MutationObserver: window.MutationObserver, NodeFilter: window.NodeFilter, Node: window.Node,
        getComputedStyle: window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true,
    });
    t.mock.method(globalThis, 'fetch', async () => Response.json([]));
    const container = window.document.getElementById('root')!;
    const root = createRoot(container);
    t.after(async () => {
        await act(async () => root.unmount());
        window.close();
    });
    return { root, container, window };
}

test('loaded Monthly and Custom planners keep weekly editing while Deliverables omits all hourly columns', async t => {
    const { root, container } = mount(t);
    const organization = { id: 'org', name: 'Test', slug: 'test', createdAt: '', subscriptionStatus: 'active' as const, planType: 'starter' };
    for (const setupScope of [monthly, plan, custom]) {
        await act(async () => root.render(h(OrganizationContext.Provider, {
            value: { organization, memberships: [], isLoading: false, setOrganization: noop },
        }, h(MonthlyPlannerCard, { client: { ...client, setupScope }, selectedMonth: '2026-12' }))));
        const html = container.innerHTML;
        assert.doesNotMatch(html, /Loading plan/);
        for (const label of ['>Planned<', '>Logged<', '>Variance<', 'Click to edit planned hours']) {
            assert.equal(html.includes(label), setupScope !== plan, label);
        }
        if (setupScope === plan) assert.match(html, /promised deliverables/);
    }
});

test('switching back preserves the ISO launch day and prefills Monthly content from saved Articles', async t => {
    flag(t, true);
    const { root, container, window } = mount(t);
    const existing = {
        ...client, launchDate: '2026-12-15T00:00:00.000Z',
        setupScope: { ...plan, deliverables: [...lines, newDeliverableLine(2)] },
    };
    await act(async () => root.render(h(OrganizationContext.Provider, {
        value: { organization: null, memberships: [], isLoading: false, setOrganization: noop },
    }, h(EditClientPanel, { client: existing, onClose: noop, onSaved: noop }))));
    const launchDay = () => container.querySelector<HTMLInputElement>('input[type=date]')!.value;
    const pieces = () => container.querySelector<HTMLInputElement>('fieldset input[type=number][step="1"]')!.valueAsNumber;
    assert.equal(launchDay(), '2026-12-15');
    const start = [...container.querySelectorAll('button')].find(b => b.textContent === 'Switch to Monthly or Custom')!;
    await act(async () => start.click());
    assert.equal(launchDay(), '2026-12-15');
    assert.equal(pieces(), 2);
    const select = container.querySelector('fieldset select') as HTMLSelectElement;
    for (const mode of ['custom', 'monthly']) {
        await act(async () => {
            select.value = mode;
            select.dispatchEvent(new window.Event('change', { bubbles: true }));
        });
        assert.equal(launchDay(), '2026-12-15');
    }
    assert.equal(pieces(), 2);
});

test('switch controls reset confirmation on target change and cancel restores the editor', async t => {
    flag(t, true);
    const { root, container, window } = mount(t);
    await act(async () => root.render(h(OrganizationContext.Provider, {
        value: { organization: null, memberships: [], isLoading: false, setOrganization: noop },
    }, h(EditClientPanel, {
        client: { ...client, launchDate: '2026-12-15T00:00:00.000Z' }, launchDateLocked: true, onClose: noop, onSaved: noop,
    }))));
    const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent === label)!;
    const save = button('Save Changes');
    const confirm = () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    await act(async () => button('Switch to Monthly or Custom').click());
    assert.equal(save.disabled, true);
    assert.match(container.textContent!, /Monthly SEO Hours.*Content pieces \/ month/);
    assert.match(container.textContent!, /deactivated and all delivered history will be kept/);
    await act(async () => confirm().click());
    assert.equal(save.disabled, false);
    await act(async () => save.click());
    assert.match(container.querySelector('[role=alert]')!.textContent!, /at least one service/);
    const select = container.querySelector('fieldset select') as HTMLSelectElement;
    await act(async () => {
        select.value = 'custom';
        select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    assert.equal(save.disabled, true);
    assert.equal(confirm().checked, false);
    assert.match(container.textContent!, /Total Estimated Hours/);
    assert.doesNotMatch(container.textContent!, /Content pieces \/ month/);
    await act(async () => button('Cancel switch').click());
    assert.match(container.textContent!, /Promised deliverables/);
    assert.equal(save.disabled, false);
});
