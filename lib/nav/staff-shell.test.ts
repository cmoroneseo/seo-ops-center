import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { reportsNavHref } from '../reports/close-nav.ts';
import { parseIdList, rememberClientId } from './recent-clients.ts';
import {
    agencyLinks,
    clientInitials,
    clientSections,
    clientStatusChip,
    isAgencyLinkActive,
    isClientLinkActive,
    isClientWorkspacePath,
    switchClientHref,
    visibleStaffChildren,
    type StaffLink,
    type StaffSection,
} from './staff-shell.ts';

const flags = { keywordTracking: true, vault: true, campaignWorkspace: false };

test('cross-client navigation uses the Across clients label on desktop and mobile', () => {
    const sidebar = readFileSync(new URL('../../components/dashboard/Sidebar.tsx', import.meta.url), 'utf8');
    const mobile = readFileSync(new URL('../../components/dashboard/MobileNav.tsx', import.meta.url), 'utf8');
    assert.match(sidebar, /title="Across clients"/);
    assert.match(sidebar, />Across clients<\/span>/);
    assert.match(mobile, />\s*Across clients\s*<\/span>/);
});

test('Summary keeps the overview tab URL in both navigation layouts', () => {
    for (const pipelineNav of [false, true]) {
        const [summary] = clientSections('summit', { ...flags, pipelineNav })[0].links;
        assert.deepEqual(summary, {
            id: 'overview', label: 'Summary', tab: 'overview', href: '/workspace/summit?tab=overview',
        });
    }
});

test('client sections follow the approved groups and omit concept rows', () => {
    const on = clientSections('summit', { keywordTracking: true, vault: false, campaignWorkspace: false });
    assert.deepEqual(on.map(section => section.label), ['Client workspace', 'Search performance', 'More']);
    assert.deepEqual(on[0].links.map(link => link.label), [
        'Summary', 'SEO Plan', 'All tasks', 'Deliverables',
    ]);
    assert.deepEqual(on[1].links.map(link => link.label), ['Search', 'Changes', 'Keyword rankings', 'Rankings']);
    assert.equal(on[1].links[0].href, '/workspace/summit?tab=insights');
    assert.equal(on[1].links[1].href, '/workspace/summit?tab=changes');
    assert.equal(on[1].links[2].href, '/workspace/summit?tab=keyword-rankings');
    assert.equal(on[1].links[3].href, '/workspace/summit?tab=rankings');
    assert.ok(on[1].links.findIndex(link => link.label === 'Search') < on[1].links.findIndex(link => link.label === 'Changes'));
    assert.ok(on[1].links.findIndex(link => link.label === 'Changes') < on[1].links.findIndex(link => link.label === 'Rankings'));

    const off = clientSections('summit', { keywordTracking: false, vault: false, campaignWorkspace: false });
    assert.equal(off[1].links.some(link => link.label === 'Rankings'), false);
    assert.equal(off[2].overflow?.some(link => link.id === 'vault'), false);
    assert.equal(clientSections('summit', flags)[2].overflow?.some(link => link.id === 'vault'), true);

    const source = readFileSync(new URL('./staff-shell.ts', import.meta.url), 'utf8');
    for (const banned of ['AI Visibility', 'Research', 'Cannibalization', 'Distribution', 'OpenSEO', 'Semrush']) {
        assert.equal(source.includes(banned), false, banned);
    }
});

test('agency menu is the readable cross-client list, with the portfolio only when that flag is on', () => {
    const plain = agencyLinks({ agencyDashboard: false });
    assert.deepEqual(plain.map(link => link.label), [
        'All clients', 'Deliverables', 'Time', 'Planner', 'Reports',
    ]);
    assert.equal(plain.find(link => link.id === 'clients')?.dividerAfter, true);
    assert.equal(plain.find(link => link.id === 'clients')?.href, '/workspace');
    assert.equal(plain.find(link => link.id === 'deliverables')?.href, '/deliverables');
    assert.equal(plain.find(link => link.id === 'time')?.href, '/timesheets');
    assert.equal(plain.find(link => link.id === 'planner')?.href, '/planner');
    assert.equal(plain.find(link => link.id === 'reports')?.href, reportsNavHref());
    assert.equal(plain.some(link => link.href === '/agency'), false);

    const flagged = agencyLinks({ agencyDashboard: true });
    assert.deepEqual(flagged.map(link => link.label), [
        'Dashboard', 'All clients', 'Deliverables', 'Time', 'Planner', 'Reports',
    ]);
    assert.equal(flagged.find(link => link.id === 'dashboard')?.href, '/agency');
    assert.equal([...plain, ...flagged].some(link => ['/dashboard', '/tasks'].includes(link.href)), false);
});

test('switching clients keeps the module, and a closed rankings flag opens Summary', () => {
    assert.equal(switchClientHref({
        fromPathname: '/workspace/summit',
        fromSearch: 'tab=rankings',
        targetClientId: 'maya',
        keywordTracking: true,
        vaultEnabled: false,
        campaignWorkspace: false,
    }), '/workspace/maya?tab=rankings');

    assert.equal(switchClientHref({
        fromPathname: '/workspace/summit',
        fromSearch: '?tab=rankings',
        targetClientId: 'maya',
        keywordTracking: false,
        vaultEnabled: false,
        campaignWorkspace: false,
    }), '/workspace/maya?tab=overview&navNotice=unavailable');

    assert.equal(switchClientHref({
        fromPathname: '/workspace/summit',
        fromSearch: 'tab=campaign&planView=tasks',
        targetClientId: 'maya',
        keywordTracking: false,
        vaultEnabled: false,
        campaignWorkspace: false,
    }), '/workspace/maya?tab=campaign&planView=tasks');

    assert.equal(switchClientHref({
        fromPathname: '/workspace/summit',
        fromSearch: 'tab=campaign&planStatus=in_progress&planAssignee=none',
        targetClientId: 'maya',
        keywordTracking: false,
        vaultEnabled: false,
        campaignWorkspace: false,
    }), '/workspace/maya?tab=campaign&planStatus=in_progress&planAssignee=none');

    assert.equal(switchClientHref({
        fromPathname: '/tasks',
        fromSearch: 'client=summit&task=old',
        targetClientId: 'maya',
        keywordTracking: true,
        vaultEnabled: true,
        campaignWorkspace: false,
    }), '/tasks?client=maya');

    assert.equal(switchClientHref({
        fromPathname: '/dashboard',
        fromSearch: '',
        targetClientId: 'maya',
        keywordTracking: false,
        vaultEnabled: false,
        campaignWorkspace: false,
    }), '/workspace/maya?tab=overview');

    assert.equal(switchClientHref({
        fromPathname: '/workspace/summit',
        fromSearch: 'tab=vault',
        targetClientId: 'maya',
        keywordTracking: true,
        vaultEnabled: false,
        campaignWorkspace: false,
    }), '/workspace/maya?tab=overview&navNotice=unavailable');
});

test('active rows follow the workspace tab, and the client list is not every workspace url', () => {
    const sections = clientSections('summit', flags);
    const rankings = sections[1].links.find(link => link.id === 'rankings');
    if (!rankings) throw new Error('missing rankings');
    const overview = sections[0].links[0];
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=rankings', rankings, flags), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=rankings', overview, flags), false);
    assert.equal(isClientLinkActive('/workspace/summit', '', overview, flags), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=rankings', overview, { keywordTracking: false, vault: true, campaignWorkspace: false }), true);
    assert.equal(isAgencyLinkActive('/workspace', '/workspace'), true);
    assert.equal(isAgencyLinkActive('/workspace/summit', '/workspace'), false);
    assert.equal(isAgencyLinkActive('/reports/close', '/reports/close?month=2026-09'), true);
    assert.equal(isAgencyLinkActive('/tasks/1', '/tasks'), true);
    assert.equal(isAgencyLinkActive('/dashboard', '/dashboard'), true);
});

test('campaign sits after Summary only while its flag is on, and a closed flag opens Summary', () => {
    const on = clientSections('summit', { keywordTracking: false, vault: false, campaignWorkspace: true });
    assert.deepEqual(on[0].links.map(link => link.label), [
        'Summary', 'Roadmap', 'All tasks', 'Deliverables',
    ]);
    assert.equal(on[0].links.some(link => link.label === 'SEO Plan' || link.tab === 'campaign'), false);
    assert.equal(on[0].links[1].href, '/workspace/summit?tab=campaign-workspace');
    assert.equal(on[0].links[1].tab, 'campaign-workspace');
    assert.ok(on[0].links.findIndex(link => link.label === 'Summary') < on[0].links.findIndex(link => link.label === 'Roadmap'));
    assert.ok(on[0].links.findIndex(link => link.label === 'Roadmap') < on[0].links.findIndex(link => link.label === 'All tasks'));

    const off = clientSections('summit', { keywordTracking: true, vault: true, campaignWorkspace: false });
    assert.equal(off[0].links.some(link => link.label === 'Roadmap' || link.tab === 'campaign-workspace'), false);
    assert.deepEqual(off[0].links.map(link => link.label).slice(0, 3), ['Summary', 'SEO Plan', 'All tasks']);

    const flagsOn = { keywordTracking: true, vault: true, campaignWorkspace: true };
    const flagsOff = { ...flagsOn, campaignWorkspace: false };
    const campaign = on[0].links[1];
    const tasks = on[0].links[2];
    const overview = on[0].links[0];
    const plan = off[0].links[1];
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign-workspace&campaignView=roadmap', campaign, flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign-workspace&campaignView=work', campaign, flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign-workspace', tasks, flagsOn), false);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign', campaign, flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=plan&overviewMonth=2026-11', campaign, flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign-workspace', overview, flagsOff), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign', plan, flagsOff), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign', campaign, flagsOff), false);

    assert.equal(switchClientHref({
        fromPathname: '/workspace/summit',
        fromSearch: 'tab=campaign&planView=tasks&overviewMonth=2026-11&overviewTask=abc',
        targetClientId: 'maya',
        keywordTracking: false,
        vaultEnabled: false,
        campaignWorkspace: true,
    }), '/workspace/maya?tab=campaign-workspace&campaignView=work&overviewMonth=2026-11&overviewTask=abc');

    assert.equal(switchClientHref({
        fromPathname: '/workspace/summit',
        fromSearch: 'tab=campaign-workspace&campaignView=results',
        targetClientId: 'maya',
        keywordTracking: false,
        vaultEnabled: false,
        campaignWorkspace: true,
    }), '/workspace/maya?tab=campaign-workspace&campaignView=results');

    assert.equal(switchClientHref({
        fromPathname: '/workspace/summit',
        fromSearch: 'tab=campaign-workspace&campaignView=roadmap',
        targetClientId: 'maya',
        keywordTracking: true,
        vaultEnabled: true,
        campaignWorkspace: false,
    }), '/workspace/maya?tab=overview&navNotice=unavailable');
});

function workspaceLink(id: string, label: string, tab: string): StaffLink {
    return { id, label, href: `/workspace/summit?tab=${tab}`, tab };
}

function legacySections(options: { keywordTracking: boolean; vault: boolean; campaignWorkspace: boolean }): StaffSection[] {
    const search: StaffLink[] = [
        workspaceLink('search', 'Search', 'insights'),
        workspaceLink('changes', 'Changes', 'changes'),
        workspaceLink('keyword-rankings', 'Keyword rankings', 'keyword-rankings'),
    ];
    if (options.keywordTracking) search.push(workspaceLink('rankings', 'Rankings', 'rankings'));
    const overflow: StaffLink[] = [
        workspaceLink('inventory', 'Site pages', 'inventory'),
        workspaceLink('portal', 'Client portal', 'portal'),
        workspaceLink('integrations', 'Integrations', 'integrations'),
    ];
    if (options.vault) overflow.push(workspaceLink('vault', 'Vault', 'vault'));
    const workspace: StaffLink[] = [workspaceLink('overview', 'Summary', 'overview')];
    if (options.campaignWorkspace) workspace.push(workspaceLink('campaign-workspace', 'Roadmap', 'campaign-workspace'));
    else workspace.push(workspaceLink('plan', 'SEO Plan', 'campaign'));
    workspace.push(
        workspaceLink('tasks', 'All tasks', 'tasks'),
        workspaceLink('deliverables', 'Deliverables', 'deliverables'),
    );
    return [
        { id: 'workspace', label: 'Client workspace', links: workspace },
        { id: 'search', label: 'Search performance', links: search },
        {
            id: 'more',
            label: 'More',
            links: [workspaceLink('topical-map', 'Topic map', 'topical-map')],
            overflow,
        },
    ];
}

function flatLinks(sections: StaffSection[]): StaffLink[] {
    const links: StaffLink[] = [];
    for (const section of sections) {
        for (const link of section.links) {
            links.push(link);
            links.push(...(link.children ?? []));
        }
        links.push(...(section.overflow ?? []));
    }
    return links;
}

test('pipeline nav off matches today\'s client items exactly', () => {
    const combos = [
        { keywordTracking: false, vault: false, campaignWorkspace: false },
        { keywordTracking: true, vault: false, campaignWorkspace: false },
        { keywordTracking: true, vault: true, campaignWorkspace: false },
        { keywordTracking: false, vault: true, campaignWorkspace: true },
        { keywordTracking: true, vault: true, campaignWorkspace: true },
    ];
    for (const options of combos) {
        const expected = legacySections(options);
        assert.deepEqual(clientSections('summit', options), expected);
        assert.deepEqual(clientSections('summit', { ...options, pipelineNav: false }), expected);
    }
});

test('pipeline nav on regroups the same routes and lists Content', () => {
    const on = clientSections('summit', {
        keywordTracking: true,
        vault: true,
        campaignWorkspace: true,
        pipelineNav: true,
    });
    assert.deepEqual(on.map(section => section.label), ['', 'Planning', 'Delivery', 'More']);
    assert.deepEqual(on.map(section => section.id), ['client', 'pipeline', 'delivery', 'more']);

    assert.deepEqual(on[0].links.map(link => link.label), ['Summary']);
    assert.equal(on[0].links[0].href, '/workspace/summit?tab=overview');

    assert.deepEqual(on[1].links.map(link => link.label), ['Topic map', 'Content', 'Changes', 'Opportunities']);
    assert.equal(on[1].links[0].href, '/workspace/summit?tab=topical-map');
    assert.equal(on[1].links[1].href, '/workspace/summit?tab=content');
    assert.equal(on[1].links[1].tab, 'content');
    assert.equal(on[1].links[2].href, '/workspace/summit?tab=changes');
    const opportunities = on[1].links[3];
    assert.equal(opportunities.href, '/workspace/summit?tab=insights');
    assert.equal(opportunities.tab, 'insights');
    assert.deepEqual(opportunities.children?.map(link => link.label), ['Site pages', 'Keyword rankings', 'Rankings']);
    assert.equal(opportunities.children?.[0].href, '/workspace/summit?tab=inventory');
    assert.equal(opportunities.children?.[1].href, '/workspace/summit?tab=keyword-rankings');
    assert.equal(opportunities.children?.[2].href, '/workspace/summit?tab=rankings');

    assert.deepEqual(on[2].links.map(link => ({ label: link.label, tab: link.tab, href: link.href })), [
        { label: 'Roadmap', tab: 'campaign-workspace', href: '/workspace/summit?tab=campaign-workspace' },
        { label: 'All tasks', tab: 'tasks', href: '/workspace/summit?tab=tasks' },
    ]);

    assert.deepEqual(on[3].links, []);
    assert.deepEqual(on[3].overflow?.map(link => link.label), [
        'Integrations', 'Portal', 'Deliverables', 'Vault',
    ]);
    assert.equal(on[3].overflow?.[0].href, '/workspace/summit?tab=integrations');
    assert.equal(on[3].overflow?.[1].href, '/workspace/summit?tab=portal');
    assert.equal(on[3].overflow?.[1].label, 'Portal');
    assert.equal(on[3].overflow?.[2].href, '/workspace/summit?tab=deliverables');
    assert.equal(on[3].overflow?.[3].href, '/workspace/summit?tab=vault');

    const labels = flatLinks(on).map(link => link.label);
    assert.equal(labels.includes('Content'), true);
    assert.equal(labels.filter(label => label === 'Content').length, 1);
    assert.equal(labels.includes('Search'), false);
    assert.equal(JSON.stringify(on).includes('tab=content'), true);
    assert.equal(labels.includes('Approvals'), false);
    const shell = readFileSync(new URL('./staff-shell.ts', import.meta.url), 'utf8');
    assert.equal(shell.includes('Content is omitted'), false);

    const legacy = clientSections('summit', {
        keywordTracking: true,
        vault: true,
        campaignWorkspace: true,
        pipelineNav: false,
    });
    assert.equal(flatLinks(legacy).some(link => link.label === 'Content' || link.tab === 'content'), false);

    const noRankings = clientSections('summit', {
        keywordTracking: false,
        vault: false,
        campaignWorkspace: false,
        pipelineNav: true,
    });
    assert.deepEqual(noRankings[1].links[3].children?.map(link => link.label), ['Site pages', 'Keyword rankings']);
    assert.equal(flatLinks(noRankings).some(link => link.label === 'Rankings' || link.id === 'vault'), false);
    assert.deepEqual(noRankings[2].links.map(link => link.label), ['SEO Plan', 'All tasks']);
    assert.equal(noRankings[2].links[0].href, '/workspace/summit?tab=campaign');
    assert.deepEqual(noRankings[3].links, []);
    assert.deepEqual(noRankings[3].overflow?.map(link => link.label), [
        'Integrations', 'Portal', 'Deliverables',
    ]);

    const flagsOn = { keywordTracking: true, vault: true, campaignWorkspace: true };
    const content = on[1].links[1];
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=content', content, flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=content', on[0].links[0], flagsOn), false);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=insights', opportunities, flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=inventory', opportunities, flagsOn), false);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=inventory', opportunities.children![0], flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=keyword-rankings', opportunities.children![1], { ...flagsOn, keywordTracking: false }), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=rankings', opportunities.children![2], flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign-workspace&campaignView=roadmap', on[2].links[0], flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign-workspace&campaignView=work', on[2].links[0], flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=campaign-workspace&campaignView=results', on[2].links[0], flagsOn), true);
    assert.equal(isClientLinkActive('/workspace/summit', 'tab=rankings', on[0].links[0], { ...flagsOn, keywordTracking: false }), true);

    const kept = [
        ['tab=insights', '/workspace/maya?tab=insights'],
        ['tab=inventory', '/workspace/maya?tab=inventory'],
        ['tab=projects&projectId=old', '/workspace/maya?tab=projects'],
        ['tab=topical-map', '/workspace/maya?tab=topical-map'],
        ['tab=content', '/workspace/maya?tab=content'],
        ['tab=approvals&approvalBatch=batch-1', '/workspace/maya?tab=overview&navNotice=unavailable'],
        ['tab=deliverables', '/workspace/maya?tab=deliverables'],
        ['tab=portal', '/workspace/maya?tab=portal'],
        ['tab=integrations', '/workspace/maya?tab=integrations'],
        ['tab=tasks', '/workspace/maya?tab=tasks'],
        ['tab=campaign-workspace&campaignView=results', '/workspace/maya?tab=campaign-workspace&campaignView=results'],
        ['tab=campaign&planView=tasks', '/workspace/maya?tab=campaign-workspace&campaignView=work'],
        ['tab=vault', '/workspace/maya?tab=vault'],
        ['tab=rankings', '/workspace/maya?tab=rankings'],
        ['tab=changes', '/workspace/maya?tab=changes'],
        ['tab=keyword-rankings', '/workspace/maya?tab=keyword-rankings'],
    ] as const;
    for (const [fromSearch, href] of kept) {
        assert.equal(switchClientHref({
            fromPathname: '/workspace/summit',
            fromSearch,
            targetClientId: 'maya',
            keywordTracking: true,
            vaultEnabled: true,
            campaignWorkspace: true,
        }), href);
    }

    assert.deepEqual(
        agencyLinks({ agencyDashboard: true }).map(link => link.label),
        ['Dashboard', 'All clients', 'Deliverables', 'Time', 'Planner', 'Reports'],
    );
});

test('status stays a real chip and long names keep a short mark', () => {
    assert.equal(clientStatusChip({ engagementModel: 'Retainer', status: 'Active' }), 'Retainer · Active');
    assert.equal(clientInitials('Summit Dental'), 'SD');
    assert.equal(clientInitials('12 Volt Automotive'), '12');
    assert.equal(clientInitials('Acme'), 'AC');
    assert.equal(clientInitials('   '), '?');
});

test('recent client ids ignore junk and keep the newest first', () => {
    assert.deepEqual(parseIdList('nope'), []);
    assert.deepEqual(parseIdList(JSON.stringify(['a', '', 'a', 2, 'b'])), ['a', 'b']);
    assert.deepEqual(rememberClientId(['b', 'c'], 'a', 2), ['a', 'b']);
    assert.deepEqual(rememberClientId(['a', 'b'], 'b', 5), ['b', 'a']);
});

test('tabless client links use agency path matching', () => {
    const link = { href: '/reports/close?month=2026-10' };
    assert.equal(isClientLinkActive('/reports', '', link, flags), true);
    assert.equal(isClientLinkActive('/reports/close', '', link, flags), true);
    assert.equal(isClientLinkActive('/reports-old', '', link, flags), false);
    assert.equal(isClientLinkActive('/workspace/summit', '?tab=reports', link, flags), false);
});

test('Across clients is active only on its destinations', () => {
    const sidebar = readFileSync(new URL('../../components/dashboard/Sidebar.tsx', import.meta.url), 'utf8');
    assert.match(sidebar, /agencyActive = agency\.some\(link => isAgencyLinkActive\(selected\.pathname, link\.href\)\)/);
    assert.match(sidebar, /className=\{navClass\(agencyActive\)\}/);
    for (const agencyDashboard of [false, true]) {
        const links = agencyLinks({ agencyDashboard });
        const active = (path: string) => links.some(link => isAgencyLinkActive(path, link.href));
        for (const path of ['/approvals', '/dashboard', '/tasks', '/workspace/summit']) {
            assert.equal(active(path), false, path);
        }
        for (const path of ['/timesheets', '/reports', '/reports/close', '/planner', '/deliverables', '/workspace']) {
            assert.equal(active(path), true, path);
        }
        assert.equal(active('/agency'), agencyDashboard);
    }
});

test('Opportunities children appear only when the parent or a child is active', () => {
    for (const keywordTracking of [false, true]) {
        const options = { ...flags, keywordTracking, pipelineNav: true };
        const opportunities = clientSections('summit', options)[1].links[3];
        const visible = (tab: string, pathname = '/workspace/summit') =>
            visibleStaffChildren(opportunities, link => isClientLinkActive(pathname, `tab=${tab}`, link, options))
                .map(link => link.label);
        const labels = keywordTracking ? ['Site pages', 'Keyword rankings', 'Rankings'] : ['Site pages', 'Keyword rankings'];
        assert.deepEqual(visible('overview'), []);
        assert.deepEqual(visible('insights'), labels);
        assert.deepEqual(visible('inventory'), labels);
        assert.deepEqual(visible('rankings'), keywordTracking ? labels : []);
        assert.deepEqual(visible('insights', '/dashboard'), []);
    }
});

test('the mobile strip uses all client section links only on client workspace pages', () => {
    const mobile = readFileSync(new URL('../../components/dashboard/MobileNav.tsx', import.meta.url), 'utf8');
    const strip = readFileSync(new URL('../../components/dashboard/ClientMobileTabStrip.tsx', import.meta.url), 'utf8');
    assert.match(mobile, /isClientWorkspacePath\(pathname\) && \(\s*<ClientMobileTabStrip sections=\{sections\}/);
    assert.match(mobile, /clientSections\(selected\.clientId, flags\)/);
    assert.match(strip, /className="[^"]*overflow-x-auto[^"]*lg:hidden/);
    assert.match(strip, /section\.links.*link\.children/);
    assert.match(strip, /section\.overflow/);
    assert.match(strip, /href=\{link\.href\}/);
    assert.match(strip, /aria-current=\{active \? 'page'/);
});

test('the client workspace route excludes the list and nested paths', () => {
    for (const path of ['/workspace/summit', '/workspace/summit/']) {
        assert.equal(isClientWorkspacePath(path), true, path);
    }
    for (const path of ['/workspace', '/workspace/', '/workspace/summit/projects', '/tasks']) {
        assert.equal(isClientWorkspacePath(path), false, path);
    }
});
