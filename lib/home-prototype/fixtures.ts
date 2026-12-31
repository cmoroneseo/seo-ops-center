import { exampleDashboard } from '../agency-dashboard/fixture';
import type { Task } from '../types';
import type { ClientSearch, HomeClient, HomeData, MetricPair, Period, Person, Role, Scenario, SearchModel } from './types';

/**
 * Fictional sample data for the Home prototype. Nothing here is real.
 * The 28-day search model comes straight from `exampleDashboard()`; the 7-day model is built to match it.
 */

export const TODAY = '2026-10-08';
const ORG = 'org-sample';

export const PEOPLE: Person[] = [
    { id: 'u-jordan', name: 'Jordan Ellis', initials: 'JE', title: 'Agency owner' },
    { id: 'u-maya', name: 'Maya Chen', initials: 'MC', title: 'SEO manager' },
    { id: 'u-leo', name: 'Leo Park', initials: 'LP', title: 'SEO specialist' },
    { id: 'u-priya', name: 'Priya Shah', initials: 'PS', title: 'SEO specialist' },
];

export const USER_FOR_ROLE: Record<Role, string> = {
    manager: 'u-maya',
    member: 'u-leo',
    owner: 'u-jordan',
};

export const ROLE_LABEL: Record<Role, string> = {
    manager: 'SEO Manager',
    member: 'Team Member',
    owner: 'Agency Owner',
};

export const SCENARIO_LABEL: Record<Scenario, string> = {
    normal: 'Normal day',
    heavy: 'Heavy day',
    clear: 'All clear',
    issues: 'Data issues',
    loading: 'Loading',
    error: 'Error',
};

export const CLIENTS: HomeClient[] = [
    { id: 'north', clientName: 'Northline Plumbing', domain: 'northline.example', accountManager: 'Maya Chen', accountManagerId: 'u-maya', tier: 1, status: 'Active' },
    { id: 'harbor', clientName: 'Harbor Dental', domain: 'harbordental.example', accountManager: 'Maya Chen', accountManagerId: 'u-maya', tier: 2, status: 'Active' },
    { id: 'bright', clientName: 'Bright Path Legal', domain: 'brightpath.example', accountManager: 'Maya Chen', accountManagerId: 'u-maya', tier: 1, status: 'Active' },
    { id: 'summit', clientName: 'Summit Roofing', domain: 'summitroofing.example', accountManager: 'Jordan Ellis', accountManagerId: 'u-jordan', tier: 2, status: 'Active' },
    { id: 'quiet', clientName: 'Quiet Studio', domain: 'quietstudio.example', accountManager: 'Jordan Ellis', accountManagerId: 'u-jordan', tier: 3, status: 'Active' },
    { id: 'fresh', clientName: 'Fresh Start Co', domain: 'freshstart.example', accountManager: 'Jordan Ellis', accountManagerId: 'u-jordan', tier: 3, status: 'Onboarding' },
];

const clientName = (id: string) => CLIENTS.find(client => client.id === id)?.clientName ?? id;
const personName = (id: string) => PEOPLE.find(person => person.id === id)?.name ?? id;

interface TaskSeed {
    id: string;
    title: string;
    client: string;
    assignee?: string;
    due?: string | null;
    priority?: Task['priority'];
    status?: Task['status'];
    category?: string;
    hours?: number;
    description?: string;
    signal?: boolean;
}

export function makeTask(seed: TaskSeed): Task {
    const assigneeIds = seed.assignee ? [seed.assignee] : [];
    return {
        id: seed.id,
        organizationId: ORG,
        clientId: seed.client,
        clientName: clientName(seed.client),
        title: seed.title,
        description: seed.description,
        assignees: assigneeIds.map(personName),
        assigneeIds,
        dueDate: seed.due ?? null,
        priority: seed.priority ?? 'medium',
        status: seed.status ?? 'todo',
        category: seed.category ?? 'technical',
        tags: [],
        subtasks: [],
        estimatedHours: seed.hours,
        customFields: seed.signal ? { signal: 'search-decline' } : undefined,
        createdAt: '2026-10-01T15:00:00Z',
    };
}

const BASE_TASKS: TaskSeed[] = [
    // Maya — SEO manager
    { id: 't-101', title: 'Approve October content calendar', client: 'harbor', assignee: 'u-maya', due: '2026-10-06', priority: 'high', category: 'content', hours: 1 },
    { id: 't-102', title: 'Send monthly report to Bright Path Legal', client: 'bright', assignee: 'u-maya', due: TODAY, priority: 'high', category: 'admin', hours: 1 },
    { id: 't-103', title: 'Review GBP post drafts', client: 'north', assignee: 'u-maya', due: TODAY, priority: 'medium', category: 'local', hours: 0.5 },
    { id: 't-104', title: 'Plan Q4 link outreach', client: 'summit', assignee: 'u-maya', due: '2026-10-12', priority: 'medium', category: 'links', hours: 2 },
    { id: 't-105', title: 'Prep quarterly strategy review', client: 'quiet', assignee: 'u-maya', due: null, priority: 'low', category: 'strategy' },
    // Leo — team member
    { id: 't-201', title: 'Fix 404s on service pages', client: 'summit', assignee: 'u-leo', due: '2026-10-07', priority: 'urgent', category: 'technical', hours: 2, description: 'Crawl found 14 broken service URLs after the site migration. Redirect each to its closest live page.' },
    { id: 't-202', title: 'Brief the “emergency plumber” landing page', client: 'north', assignee: 'u-leo', due: TODAY, priority: 'high', category: 'content', hours: 1.5 },
    { id: 't-203', title: 'Update LocalBusiness schema', client: 'harbor', assignee: 'u-leo', due: '2026-10-09', priority: 'medium', category: 'technical', hours: 1 },
    { id: 't-204', title: 'Build citation batch 3', client: 'summit', assignee: 'u-leo', due: '2026-10-13', priority: 'low', category: 'local', hours: 3 },
    { id: 't-205', title: 'Compress hero images on practice-area pages', client: 'bright', assignee: 'u-leo', due: null, priority: 'low', category: 'technical', hours: 1 },
    // Priya — team member
    { id: 't-301', title: 'Refresh title tags on practice pages', client: 'bright', assignee: 'u-priya', due: '2026-10-05', priority: 'medium', category: 'technical', hours: 2 },
    { id: 't-302', title: 'Investigate Summit Roofing impressions drop', client: 'summit', assignee: 'u-priya', due: '2026-10-09', priority: 'high', status: 'in_progress', category: 'technical', signal: true, description: 'Impressions down 11% over 28 days. Check lost rankings on “roof replacement” pages.' },
    // Unassigned
    { id: 't-401', title: 'Connect Search Console', client: 'fresh', due: '2026-10-09', priority: 'high', category: 'admin' },
    { id: 't-402', title: 'Refresh location pages', client: 'harbor', due: null, priority: 'medium', category: 'content' },
];

const HEAVY_EXTRA: TaskSeed[] = [
    { id: 't-111', title: 'Answer audit questions from the practice owner', client: 'harbor', assignee: 'u-maya', due: '2026-10-02', priority: 'urgent', category: 'admin', hours: 1 },
    { id: 't-112', title: 'Fix redirect chain on /services', client: 'north', assignee: 'u-maya', due: '2026-10-05', priority: 'high', category: 'technical', hours: 1 },
    { id: 't-113', title: 'Sign off on new blog brief', client: 'summit', assignee: 'u-maya', due: TODAY, priority: 'medium', category: 'content', hours: 0.5 },
    { id: 't-211', title: 'Rewrite meta descriptions for top 20 pages', client: 'harbor', assignee: 'u-leo', due: '2026-10-03', priority: 'high', category: 'technical', hours: 3 },
    { id: 't-212', title: 'Submit updated sitemap', client: 'bright', assignee: 'u-leo', due: '2026-10-06', priority: 'medium', category: 'technical', hours: 0.5 },
    { id: 't-311', title: 'Publish service-area blog post', client: 'north', assignee: 'u-priya', due: '2026-10-01', priority: 'high', category: 'content', hours: 2 },
    { id: 't-312', title: 'Disavow spam links', client: 'summit', assignee: 'u-priya', due: '2026-10-04', priority: 'medium', category: 'links', hours: 1 },
    { id: 't-411', title: 'Audit Quiet Studio tracking setup', client: 'quiet', due: '2026-10-07', priority: 'high', category: 'admin' },
    { id: 't-412', title: 'Draft Q4 roadmap', client: 'bright', due: null, priority: 'medium', category: 'strategy' },
    { id: 't-413', title: 'Reply to review spike', client: 'north', due: TODAY, priority: 'high', category: 'local' },
];

/** All-clear: nothing overdue, nothing due today, nothing unassigned. */
const CLEAR_TASKS: TaskSeed[] = [
    { id: 't-101', title: 'Approve October content calendar', client: 'harbor', assignee: 'u-maya', due: '2026-10-06', priority: 'high', status: 'done', category: 'content' },
    { id: 't-104', title: 'Plan Q4 link outreach', client: 'summit', assignee: 'u-maya', due: '2026-10-12', priority: 'medium', category: 'links', hours: 2 },
    { id: 't-105', title: 'Prep quarterly strategy review', client: 'quiet', assignee: 'u-maya', due: null, priority: 'low', category: 'strategy' },
    { id: 't-203', title: 'Update LocalBusiness schema', client: 'harbor', assignee: 'u-leo', due: '2026-10-09', priority: 'medium', category: 'technical', hours: 1 },
    { id: 't-204', title: 'Build citation batch 3', client: 'summit', assignee: 'u-leo', due: '2026-10-13', priority: 'low', category: 'local', hours: 3 },
    { id: 't-303', title: 'Outline November blog cluster', client: 'bright', assignee: 'u-priya', due: '2026-10-14', priority: 'medium', category: 'content' },
];

// ---------- search ----------

const LABELS: Record<Period, { current: string; previous: string }> = {
    '28d': { current: 'Sep 10 – Oct 7', previous: 'Aug 13 – Sep 9' },
    '7d': { current: 'Oct 1 – Oct 7', previous: 'Sep 24 – Sep 30' },
};

function pair(current: number | null, previous: number | null): MetricPair {
    return { current, previous };
}

function search28(): ClientSearch[] {
    const model = exampleDashboard();
    return model.cards.map(card => {
        const measured = card.metrics.clicks.value != null;
        const stale = card.clientId === 'quiet';
        const status: ClientSearch['status'] = measured ? 'ok' : stale ? 'stale' : 'not_synced';
        return {
            clientId: card.clientId,
            name: card.name,
            domain: card.domain,
            status,
            statusNote: measured ? null : stale ? 'No data since Aug 1 — sync stopped' : 'Search Console never connected',
            clicks: pair(card.metrics.clicks.value, card.metrics.clicks.previous),
            impressions: pair(card.metrics.impressions.value, card.metrics.impressions.previous),
            ctr: pair(card.metrics.ctr.value, card.metrics.ctr.previous),
            position: pair(card.metrics.position.value, card.metrics.position.previous),
            comparable: measured,
            comparabilityNote: null,
            spark: measured ? card.series.clicks.map(value => value ?? 0) : [],
            queries: card.queries,
        };
    });
}

function withPairs(
    base: ClientSearch,
    clicks: [number, number],
    impressions: [number, number],
    position: [number, number],
    spark: number[],
): ClientSearch {
    return {
        ...base,
        clicks: pair(clicks[0], clicks[1]),
        impressions: pair(impressions[0], impressions[1]),
        ctr: pair(clicks[0] / impressions[0], clicks[1] / impressions[1]),
        position: pair(position[0], position[1]),
        spark,
        queries: base.queries.map(query => ({ ...query, clicks: Math.round(query.clicks / 4) })),
    };
}

function search7(from28: ClientSearch[]): ClientSearch[] {
    const values: Record<string, [[number, number], [number, number], [number, number]]> = {
        north: [[2980, 3050], [49800, 56900], [8.3, 8.5]],
        harbor: [[930, 1290], [41200, 52800], [14.6, 12.1]],
        bright: [[2240, 1820], [25100, 21900], [5.9, 6.6]],
        summit: [[760, 720], [13400, 13100], [11.6, 11.9]],
    };
    return from28.map(client => {
        const v = values[client.clientId];
        if (!v) return { ...client };
        return withPairs(client, v[0], v[1], v[2], client.spark.slice(-7));
    });
}

type Patch = Partial<Record<string, { clicks?: [number, number]; impressions?: [number, number]; position?: [number, number] }>>;

function patch(clients: ClientSearch[], changes: Patch, days = 28): ClientSearch[] {
    return clients.map(client => {
        const change = changes[client.clientId];
        if (!change) return client;
        const clicks: [number, number] = change.clicks ?? [client.clicks.current ?? 0, client.clicks.previous ?? 0];
        const impressions: [number, number] = change.impressions ?? [client.impressions.current ?? 0, client.impressions.previous ?? 0];
        const position: [number, number] = change.position ?? [client.position.current ?? 0, client.position.previous ?? 0];
        const spark = client.spark.length ? client.spark : Array.from({ length: days }, (_, i) => Math.round((clicks[0] / days) * (1 + Math.sin(i / 3) * 0.12)));
        return {
            ...withPairs({ ...client, status: 'ok', statusNote: null, comparable: true }, clicks, impressions, position, spark),
            queries: client.queries.length ? client.queries : [{ query: `${client.name.split(' ')[0].toLowerCase()} near me`, clicks: Math.round(clicks[0] * 0.08) }],
        };
    });
}

function model(period: Period, clients: ClientSearch[], extra: Partial<SearchModel> = {}): SearchModel {
    return {
        period,
        currentLabel: LABELS[period].current,
        previousLabel: LABELS[period].previous,
        throughDate: '2026-10-07',
        preliminary: false,
        preliminaryNote: null,
        clients,
        ...extra,
    };
}

function searchFor(scenario: Scenario): Record<Period, SearchModel> {
    const base28 = search28();
    const base7 = search7(base28);

    if (scenario === 'heavy') {
        return {
            '28d': model('28d', patch(base28, {
                north: { clicks: [12400, 14300], impressions: [210000, 236000] },
                summit: { position: [11.8, 9.6], impressions: [54000, 66000] },
            })),
            '7d': model('7d', patch(base7, {
                summit: { clicks: [760, 940], impressions: [13400, 16200] },
                bright: { position: [7.9, 6.6] },
            }, 7)),
        };
    }

    if (scenario === 'clear') {
        const fix = (list: ClientSearch[], days: number) =>
            patch(
                list,
                {
                    quiet: { clicks: [days * 41, days * 39], impressions: [days * 980, days * 950], position: [12.4, 12.6] },
                    fresh: { clicks: [days * 22, days * 20], impressions: [days * 610, days * 590], position: [18.2, 18.9] },
                },
                days,
            );
        return {
            '28d': model('28d', fix(patch(base28, {
                harbor: { clicks: [4200, 3900], impressions: [180000, 171000], position: [14.2, 14.8] },
                summit: { impressions: [54000, 51000] },
            }), 28)),
            '7d': model('7d', fix(patch(base7, {
                harbor: { clicks: [930, 880], impressions: [41200, 39000], position: [14.6, 15.0] },
                north: { impressions: [49800, 48100] },
            }, 7), 7)),
        };
    }

    if (scenario === 'issues') {
        const incomparable = (list: ClientSearch[], covered: string) =>
            list.map(client =>
                client.clientId === 'bright'
                    ? { ...client, comparable: false, comparabilityNote: `Previous period covers only ${covered} — Search Console was connected mid-period` }
                    : client.clientId === 'north'
                      ? { ...client, status: 'sync_error' as const, statusNote: 'Last sync failed Oct 7 — token expired', clicks: pair(null, client.clicks.previous), impressions: pair(null, client.impressions.previous), ctr: pair(null, null), position: pair(null, null), spark: [] }
                      : client,
            );
        const preliminary = { preliminary: true, preliminaryNote: 'Oct 5 – Oct 7 are preliminary. Search Console may still revise them.' };
        return {
            '28d': model('28d', incomparable(base28, '12 of 28 days'), preliminary),
            '7d': model('7d', incomparable(base7, '3 of 7 days'), preliminary),
        };
    }

    return { '28d': model('28d', base28), '7d': model('7d', base7) };
}

export function buildScenario(scenario: Scenario): HomeData {
    const seeds = scenario === 'clear' ? CLEAR_TASKS : scenario === 'heavy' ? [...BASE_TASKS, ...HEAVY_EXTRA] : BASE_TASKS;
    return {
        today: TODAY,
        people: PEOPLE,
        clients: CLIENTS,
        tasks: seeds.map(makeTask),
        search: searchFor(scenario),
    };
}
