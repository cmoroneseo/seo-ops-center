export type Opportunity = { query: string; position: number };

type Intake = {
    client: string;
    month: string;
    due: number;
    scheduled: number | null;
    hours: string;
    focus: string;
    market: string;
    opportunities: Opportunity[];
    pending: string[];
    linked: boolean;
    analyticsReady: boolean;
    local: boolean;
};

export function campaignDraft(input: Intake) {
    const { client, month, due, scheduled, hours, pending, linked, analyticsReady, local } = input;
    const market = input.market.trim();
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
    const slots = Array.from({ length: Math.max(0, gap ?? 0) }, (_, index) => {
        const topics = [target, ...candidates.filter(row => row !== evidence).map(row => row.query)];
        return topics[index] || 'Select an uncovered service topic after checking the calendar';
    });
    const phases = [
        {
            title: 'Confirm scope and establish a baseline',
            actions: [
                ...(!linked ? ['Account manager · Verify the domain and Basecamp project before release.'] : []),
                ...pending.map(item => 'Operations · ' + item),
                analyticsReady ? 'Analyst · Validate a lead event and record the last 28 days of qualified organic leads.'
                    : 'Analyst · Hold lead comparisons until tracking is verified. Continue public site research.',
                'Technical SEO · Check crawlability, indexing and canonical URLs for priority pages.',
                local ? 'Local SEO · Compare verified service areas with Business Profile and directory listings.'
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
    const objective = 'Grow qualified organic inquiries for ' + client + (market ? ' in ' + market : '') + '.';
    const basis = evidence ? 'Search Console · “' + evidence.query + '” · Average position ' + evidence.position.toFixed(1)
        : target ? 'Topic supplied in intake · Validate demand and search intent.' : 'Keyword research pending.';
    const summary = [client + ' · Campaign draft · ' + month, objective, basis,
        (hours || 'Unconfirmed') + ' monthly SEO hours · ' + due + ' due · ' + (scheduled ?? 'Unknown') + ' scheduled',
        decision, ...slots.map((slot, index) => 'Candidate ' + (index + 1) + ' · ' + slot),
        ...phases.map((phase, index) => ['Day ' + (index + 1) * 30 + ' · ' + phase.title, ...phase.actions, phase.measure].join('\n')),
    ].join('\n\n');
    return { target, decision, slots, phases, objective, basis, summary };
}
