import { dateOffset } from '@/lib/gsc/history';
import { eachDate, type DateSpan } from '@/lib/search-reporting/range';
import { completeCalendarLeadDates, type LeadCounts } from '@/lib/search-reporting/tracked-pages-whatconverts';
import { aggregateWhatConvertsLeadsForPages, isSeoChannel, type LeadRow, type SeoChannel } from './normalize';
import type { Profile } from './store';

export type SeoLeadRow = Pick<LeadRow, 'lead_id' | 'date_created' | 'lead_date_pt' | 'lead_type' |
    'landing_host' | 'landing_path' | 'page_key' | 'channel_bucket' | 'lead_source' | 'answer_status' | 'call_duration_seconds' |
    'is_qualified_call' | 'phone_name' | 'spam' | 'duplicate'>;

type MetricRow = Pick<SeoLeadRow, 'lead_date_pt' | 'lead_type' | 'channel_bucket' | 'answer_status' | 'is_qualified_call'>;

type CoverageProfile = Pick<Profile, 'organizationId' | 'clientId' | 'profileId' | 'syncStatus' | 'syncedRanges'>;

export function leadWindows(span: DateSpan, profile: CoverageProfile | null, pacificToday: string) {
    const dates = eachDate(span.start, span.end);
    // Delegate both PT midnight boundaries (including DST) to the Tracked Pages aggregator.
    function coverage(start: string, end: string, priorStart: string, priorEnd: string) {
        return aggregateWhatConvertsLeadsForPages([], [], {
            preStart: priorStart, preEnd: priorEnd, postStart: start, postEnd: end,
        }, profile).client;
    }
    const coveredTail = new Set(dates.filter(day => day >= pacificToday && coverage(day, day, day, day).post));
    const complete = completeCalendarLeadDates(dates, coveredTail, pacificToday);
    const end = complete.at(-1) ?? dateOffset(span.start, -1);
    const priorStart = dateOffset(span.start, -complete.length);
    const priorEnd = dateOffset(span.start, -1);
    const { pre, post } = coverage(span.start, end, priorStart, priorEnd);
    return {
        start: span.start, end, priorStart, priorEnd, omittedIncompleteToday: complete.length < dates.length,
        isWindowCovered: post !== null, isPriorWindowCovered: pre !== null,
    };
}
type Windows = ReturnType<typeof leadWindows>;

function counts() {
    return { calls: 0, qualifiedCalls: 0, forms: 0, textMessages: 0 };
}
function totals() {
    return { ...counts(), total: 0 };
}
function period() {
    return { total: totals(), organic: totals(), gbp: totals(), ai: totals(), answered: 0, missed: 0, unknown: 0 };
}
function count(bucket: LeadCounts, row: MetricRow) {
    if (row.lead_type === 'Phone Call') {
        bucket.calls++;
        if (row.is_qualified_call) bucket.qualifiedCalls++;
    } else if (row.lead_type === 'Web Form') bucket.forms++;
    else bucket.textMessages++;
}

// Only explicit outcomes enter the answer/missed denominator. Null and new provider
// statuses stay unknown. Qualification is the stored flag, as a share of ALL calls.
function callRates({ answered, missed, unknown, total }: ReturnType<typeof period>) {
    const known = answered + missed;
    return {
        answered, missed, unknown, calls: total.calls, qualifiedCalls: total.qualifiedCalls,
        answerRate: known ? answered / known : null,
        missedCallRate: known ? missed / known : null,
        qualifiedRate: total.calls ? total.qualifiedCalls / total.calls : null,
    };
}
const missedOutcomes = new Set([
    'missed', 'no answer', 'not answered', 'unanswered', 'busy', 'call canceled', 'call cancelled', 'voicemail',
]);

type Page = LeadCounts & {
    pageKey: string; landingHost: string; landingPath: string; canonicalUrl: string;
    tracked: boolean; totalLeads: number; aiLeads: number; lastLeadDatePt: string;
};

// Normal sync already strips queries and rejects contact-like labels. Fail closed
// for malformed historical attribution too, keeping the lead in channel totals.
function attribution(value: string | null) {
    if (!value || /[@?#\u0000-\u001f]|:\/\/|%(?:3f|23|40)|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:\d[ ().+-]*){10}/i.test(value)) return null;
    return value;
}

function recentLead(row: SeoLeadRow, channelBucket: SeoChannel, landingPath: string | null) {
    return {
        leadId: row.lead_id, dateCreated: row.date_created, leadDatePt: row.lead_date_pt,
        channelBucket, leadType: row.lead_type, landingPath,
        leadSource: attribution(row.lead_source),
        answerStatus: attribution(row.answer_status), callDurationSeconds: row.call_duration_seconds,
        isQualifiedCall: row.lead_type === 'Phone Call' && row.is_qualified_call,
        phoneName: attribution(row.phone_name), spam: row.spam, duplicate: row.duplicate,
    };
}

// Shared counts never need attribution or identifiers. Only the staff report
// collects additional details for eligible current-period rows.
export function aggregateLeadMetrics<T extends MetricRow>(
    rows: T[], windows: Windows, onCurrent?: (row: T, channel: SeoChannel) => void,
) {
    const { start, end, priorStart, isWindowCovered, isPriorWindowCovered } = windows;
    const current = period();
    const prior = period();
    const daily = new Map((isWindowCovered ? eachDate(start, end) : []).map(date =>
        [date, { date, organic: totals(), gbp: totals(), ai: totals() }]));
    for (const row of rows) {
        const channel = row.channel_bucket;
        const day = row.lead_date_pt;
        if (!isWindowCovered || !isSeoChannel(channel) ||
            day > end || day < (isPriorWindowCovered ? priorStart : start)) continue;
        const target = day < start ? prior : current;
        for (const bucket of [target.total, target[channel]]) {
            count(bucket, row);
            bucket.total++;
        }
        if (row.lead_type === 'Phone Call') {
            const answer = row.answer_status?.trim().toLowerCase();
            if (answer === 'answered') target.answered++;
            else if (answer && missedOutcomes.has(answer)) target.missed++;
            else target.unknown++;
        }
        if (target === prior) continue;
        const series = daily.get(day)![channel];
        count(series, row);
        series.total++;
        onCurrent?.(row, channel);
    }
    const { organic, gbp, ai, total } = current;
    const rates = callRates(current);
    const previous = callRates(prior);
    const missedCallRate = isWindowCovered ? rates.missedCallRate : null;
    // Signed lead counts and rate differences (fractions), including a measured zero baseline.
    const delta = (value: number | null, before: number | null) =>
        isWindowCovered && isPriorWindowCovered && value !== null && before !== null ? value - before : null;
    return {
        kpis: isWindowCovered ? { total, organic, gbp, ai, callRates: rates } : null,
        deltas: {
            total: delta(total.total, prior.total.total), organic: delta(organic.total, prior.organic.total),
            gbp: delta(gbp.total, prior.gbp.total), ai: delta(ai.total, prior.ai.total),
            answerRate: delta(rates.answerRate, previous.answerRate),
            qualifiedRate: delta(rates.qualifiedRate, previous.qualifiedRate),
        },
        trend: [...daily.values()],
        missedCallRate, highMissedCallAlert: total.calls >= 5 && missedCallRate !== null && missedCallRate > 0.25,
    };
}

export function aggregateLeads(rows: SeoLeadRow[], windows: Windows, tracked: ReadonlySet<string>) {
    const pages = new Map<string, Page>();
    const unattributedOrganic = { ...counts(), totalLeads: 0, aiLeads: 0, lastLeadDatePt: null as string | null };
    const recent: ReturnType<typeof recentLead>[] = [];
    const metrics = aggregateLeadMetrics(rows.filter(row => !row.spam && !row.duplicate), windows, (row, channel) => {
        const day = row.lead_date_pt;
        const landingPath = row.landing_path?.startsWith('/') ? attribution(row.landing_path) : null;
        recent.push(recentLead(row, channel, landingPath));
        // GBP stays off landing-page tables. Organic and AI Search both have website landings.
        if (channel !== 'organic' && channel !== 'ai') return;
        const landingHost = row.landing_host && /^[a-z0-9.-]+$/i.test(row.landing_host) ? attribution(row.landing_host) : null;
        const pageKey = attribution(row.page_key);
        if (pageKey && landingHost && landingPath && !pages.has(pageKey)) {
            // WhatConverts already canonicalizes aliases into the tracked page_key.
            pages.set(pageKey, { pageKey, landingHost, landingPath, canonicalUrl: 'https://' + landingHost + landingPath,
                tracked: tracked.has(pageKey), ...counts(), totalLeads: 0, aiLeads: 0, lastLeadDatePt: day });
        }
        const page = (pageKey && pages.get(pageKey)) || unattributedOrganic;
        if (channel === 'ai') page.aiLeads++;
        else {
            count(page, row);
            page.totalLeads++;
        }
        if (!page.lastLeadDatePt || day > page.lastLeadDatePt) page.lastLeadDatePt = day;
    });
    return {
        ...metrics,
        pages: [...pages.values()].sort((a, b) =>
            b.totalLeads - a.totalLeads || b.aiLeads - a.aiLeads || a.pageKey.localeCompare(b.pageKey)),
        unattributedOrganic: windows.isWindowCovered ? unattributedOrganic : null,
        recent: recent.sort((a, b) => Date.parse(b.dateCreated) - Date.parse(a.dateCreated) || b.leadId - a.leadId).slice(0, 200),
    };
}

export type LeadsReport = ReturnType<typeof aggregateLeads> & Windows & {
    connected: boolean;
    syncStatus: Profile['syncStatus'] | 'unmapped';
    lastSyncedAt: string | null;
    lastError: string | null;
    syncedRanges: Profile['syncedRanges'];
    canManageIntegrations: boolean;
    canTrackPages: boolean;
};
