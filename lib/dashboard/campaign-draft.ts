import type { ApprovedGuidance } from './brand-intelligence';

export type Opportunity = { query: string; position: number };

type Intake = {
    client: string;
    month: string;
    due: number;
    scheduled: number | null;
    hours: string;
    focus: string;
    opportunities: Opportunity[];
    pending: string[];
    linked: boolean;
    analyticsReady: boolean;
    /** Approved brand guidance; null when no account is linked or it could not be loaded. */
    guidance: ApprovedGuidance | null;
};

const SERVICE_AREA = /service area|cities|region|location/i;

/**
 * A 90-day campaign draft built only from the inputs given: scope, the content
 * calendar, Search Console research and approved brand guidance. Anything it
 * could not use is listed in missing instead of being filled in.
 */
export function campaignDraft(input: Intake) {
    const { client, month, due, scheduled, hours, pending, linked, analyticsReady, guidance } = input;
    const entries = guidance?.entries ?? [];
    const facts = entries.filter(row => row.kind === 'Fact');
    const voice = entries.filter(row => row.kind === 'Voice');
    const insights = entries.filter(row => row.kind === 'Customer insight');
    const market = facts.find(row => SERVICE_AREA.test(row.label))?.value.trim() ?? '';
    const gap = scheduled === null ? null : due - scheduled;
    const seen = new Set<string>();
    const candidates = input.opportunities.filter(row => {
        const key = row.query.trim().toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    const target = input.focus.trim() || candidates[0]?.query;
    const evidence = candidates.find(row => row.query.trim().toLowerCase() === target?.toLowerCase());
    const decision = gap === null ? 'Confirm the calendar before adding assignments.'
        : gap < 0 ? 'Review ' + Math.abs(gap) + ' pieces above scope before release.'
        : gap === 0 ? 'Use the existing calendar. Review the next scheduled piece.'
        : 'Plan ' + gap + (gap === 1 ? ' remaining piece.' : ' remaining pieces.');
    const topics = [target, ...candidates.filter(row => row !== evidence).map(row => row.query)];
    // Without enough topics the placeholder appears once, not once per remaining piece.
    const slots = [...new Set(Array.from({ length: Math.max(0, gap ?? 0) }, (_, index) =>
        topics[index] || 'Select an uncovered service topic after checking the calendar'))];
    // A value that only restates its label stays as the label. Any other wording is kept.
    const insightNote = (row: { label: string; value: string }) => {
        const label = row.label.trim();
        const value = row.value.trim();
        return value.toLowerCase().startsWith(label.toLowerCase()) ? label : label + ' — ' + value;
    };
    const rules = [
        facts.length ? 'Claims · State only these approved facts: ' + facts.map(row => row.label + ' — ' + row.value).join('; ') + '.'
            : 'Claims · Make no business claims until facts are approved in Brand and voice guidance.',
        voice.length ? 'Voice · ' + voice.map(row => row.value).join(' ')
            : 'Voice · No approved voice yet. Confirm tone with the client before drafting.',
        ...(insights.length ? ['What customers care about · ' + insights.map(insightNote).join(', ') +
            '. Use these to choose angles and examples, never as claims.'] : []),
    ];
    const phases = [
        {
            title: 'Confirm scope and establish a baseline',
            actions: [
                ...(!linked ? ['Account manager · Verify the domain and Basecamp project before release.'] : []),
                ...pending.map(item => 'Operations · ' + item),
                analyticsReady ? 'Analyst · Validate a lead event and record the last 28 days of qualified organic leads.'
                    : 'Analyst · Hold lead comparisons until tracking is verified. Continue public site research.',
                'Technical SEO · Check crawlability, indexing and canonical URLs for priority pages.',
                market ? 'Strategist · Confirm whether local optimization for ' + market + ' belongs in scope.'
                    : 'Strategist · Confirm whether local optimization belongs in scope.',
                'Content lead · ' + decision,
            ],
            measure: 'Check approved or published pieces against ' + due + ' due in ' + month + '.',
        },
        {
            title: 'Test one improvement',
            actions: [
                target ? 'Strategist · Compare competing pages for “' + target + '” and select one landing page.'
                    : 'Strategist · Select a query and landing page from the approved keyword map.',
                'Editor · Draft one change to the heading or answer. Record the hypothesis, control and approval in SEO Tests before publication.',
            ],
            measure: 'Review clicks, impressions and position at 7, 14 and 28 days. Flag incomplete windows.',
        },
        {
            title: 'Decide what to repeat',
            actions: [
                'Analyst · Compare the test with similar unchanged pages and check seasonal demand.',
                'Strategist · Keep, revise or retire the tactic. Propose the next content cycle within the approved scope.',
            ],
            measure: 'Report qualified organic leads when verified, delivery against commitments and the 56-day result when available.',
        },
    ];
    const missing = [
        ...(!linked ? ['A linked Basecamp project and website domain'] : []),
        ...(scheduled === null ? ['Scheduled content for ' + (month || 'this month')] : []),
        ...(!(+hours > 0) ? ['Monthly SEO hours'] : []),
        ...(!candidates.length ? ['Keyword research from Search Console'] : []),
        ...(!analyticsReady ? ['Google Analytics and Search Console connections'] : []),
        ...(!guidance ? ['Brand and voice guidance (not available)']
            : [...(!facts.length ? ['Approved business facts'] : []), ...(!voice.length ? ['Approved brand voice'] : [])]),
        ...(!market ? ['Service area'] : []),
    ];
    const revision = guidance?.revision ?? null;
    const source = !guidance ? 'Brand guidance unavailable'
        : entries.length ? 'Brand guidance version ' + revision : 'No approved brand guidance yet';
    const objective = 'Grow qualified organic inquiries for ' + client + (market ? ' in ' + market : '') + '.';
    const basis = evidence ? 'Search Console · “' + evidence.query + '” · Average position ' + evidence.position.toFixed(1)
        : target ? 'Topic supplied in intake · Validate demand and search intent.' : 'Keyword research pending.';
    const summary = [client + ' · Campaign draft for strategist approval · ' + month, objective, basis,
        (hours || 'Unconfirmed') + ' monthly SEO hours · ' + due + ' due · ' + (scheduled ?? 'Unknown') + ' scheduled',
        source, ...rules,
        decision, ...slots.map(slot => 'Content candidate · ' + slot),
        ...phases.map((phase, index) => ['Day ' + (index + 1) * 30 + ' · ' + phase.title, ...phase.actions, phase.measure].join('\n')),
        ...(missing.length ? ['Missing before approval\n' + missing.map(item => '• ' + item).join('\n')] : []),
    ].join('\n\n');
    return { target, decision, slots, phases, rules, missing, revision, source, objective, basis, summary };
}
