import { parseHttpUrl } from '@/lib/search-reporting/proof';
import { normalizeClientDomain, type BeforeAfterWindows } from '@/lib/search-reporting/tracked-pages';
import { utcMillis, type RawLead, type SyncWindow } from './client';

export type SyncStatus = 'never_synced' | 'ok' | 'invalid_profile_410' | 'error';
export type Channel = 'organic' | 'gbp' | 'ai' | 'paid' | 'direct' | 'referral' | 'other';
/** Earned SEO leads. Paid, direct, referral and other stay out of every staff and portal surface. */
export const SEO_BUCKETS = ['organic', 'gbp', 'ai'] as const;
export type SeoChannel = (typeof SEO_BUCKETS)[number];

export function isSeoChannel(value: string | null | undefined): value is SeoChannel {
    return value === 'organic' || value === 'gbp' || value === 'ai';
}
type LeadType = 'Phone Call' | 'Web Form' | 'Text Message';
export interface LeadScope {
    organizationId: string;
    clientId: string;
    profileId: number;
    domain: string | null;
    hostAliases: string[];
}

const pacific = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function leadDatePt(iso: string): string {
    return pacific.format(utcMillis(iso));
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

// Marketing labels can themselves be URLs or user-supplied UTMs. Reject embedded
// query strings, email addresses, phone-like labels, IPs and control characters.
function label(value: unknown): string | null {
    const s = text(value);
    if (!s || s.length > 255 || /[@?#&=\u0000-\u001f]|:\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:\d[ ().+-]*){10}/.test(s)) return null;
    return s;
}

export const GHL_HOST = 'api.leadconnectorhq.com';

export function landingPage(raw: RawLead, scope: Pick<LeadScope, 'domain' | 'hostAliases'>) {
    const canonical = normalizeClientDomain(scope.domain);
    // A present but invalid or external landing page never falls back to the conversion page.
    const url = parseHttpUrl(text(raw.landing_url) ?? text(raw.lead_url));
    const host = url?.hostname.toLowerCase().replace(/^www\./, '');
    if (!url || !canonical || !host || host === GHL_HOST ||
        (host !== canonical && !scope.hostAliases.some(alias => normalizeClientDomain(alias) === host))) return null;

    let path = url.pathname;
    try { path = decodeURIComponent(path); } catch { /* Same malformed escape fallback as normalizeResultUrl. */ }
    path = path.replace(/\/+$/, '').replace(/\/index\.(html|php)$/i, '').replace(/\/+$/, '') || '/';
    if (/[@?#\u0000-\u001f]/.test(path)) return null;
    return {
        host, path,
        // Tracked Pages keys use the canonical host and a decoded lowercase path, even for aliases.
        pageKey: canonical + path.toLowerCase(),
        source: label(url.searchParams.get('utm_source')),
        medium: label(url.searchParams.get('utm_medium')),
        campaign: label(url.searchParams.get('utm_campaign')),
        hasGclid: Boolean(url.searchParams.get('gclid')),
        hasFbclid: Boolean(url.searchParams.get('fbclid')),
    };
}

interface Attribution { source?: string | null; medium?: string | null; campaign?: string | null }
interface ClickIds { hasGclid?: boolean; hasFbclid?: boolean }

function paidMedium(medium: string) {
    return /^(cpc|ppc|paid|cpm|display|paidsocial|paid[ _-]social|paid[ _-]search)$/.test(medium);
}

export function classifyChannel(lead: Attribution, utm?: Attribution | null, clicks?: ClickIds | null): Channel {
    const source = (lead.source || utm?.source || '').trim().toLowerCase();
    const medium = (lead.medium || utm?.medium || '').trim().toLowerCase();
    // Paid wins over GBP and AI so chatgpt / paid and click-ID leads stay out of earned SEO.
    // Preserve paid attribution on the observed CPC leads with stale Ecoworkz gbp_listing tags.
    if (clicks?.hasGclid || clicks?.hasFbclid || paidMedium(medium) ||
        (['fb', 'ig', 'facebookppc', 'facebookad', 'meta', 'an'].includes(source) && (!medium || medium === '(none)'))) return 'paid';
    // Explicit GBP links win even for ChatGPT.
    if (medium === 'gbp' || utm?.medium?.toLowerCase() === 'gbp' || (source === 'gmb' && medium === 'organic')) return 'gbp';
    if (/^(?:www\.)?(?:chatgpt|chat\.openai|perplexity|gemini(?:\.google)?|claude|copilot(?:\.microsoft)?)(?:\.com|\.ai)?$/.test(source)) return 'ai';
    if ((utm?.source || source).toLowerCase() === 'google' && (utm?.medium || medium).toLowerCase() === 'organic'
        && (utm?.campaign || lead.campaign)?.toLowerCase() === 'gbp_listing') return 'gbp';
    if (medium === 'organic' && ['google', 'bing', 'yahoo'].includes(source)) return 'organic';
    if (medium === 'referral' && /^(?:[\w-]+\.)*(duckduckgo|brave|ecosia|startpage|norton|nortonsafesearch)(?:\.com|\.org)?$/.test(source)) return 'organic';
    if (source === '(direct)') return 'direct';
    return medium === 'referral' ? 'referral' : 'other';
}

export function leadId(raw: RawLead): number {
    if (!Number.isSafeInteger(raw.lead_id) || Number(raw.lead_id) <= 0) throw new Error('Invalid WhatConverts lead ID.');
    return Number(raw.lead_id);
}

/** Explicit allowlist. Never copy the response, raw URLs, free-form fields or click IDs. */
export function leadToRow(raw: RawLead, scope: LeadScope, syncedAt: string) {
    const type = raw.lead_type;
    if ((type !== 'Phone Call' && type !== 'Web Form' && type !== 'Text Message') ||
        raw.spam === true || raw.duplicate === true || raw.lead_state === 'In Progress') return null;
    const landing = landingPage(raw, scope);
    const source = label(raw.lead_source);
    const medium = label(raw.lead_medium);
    const campaign = label(raw.lead_campaign);
    const duration = typeof raw.call_duration_seconds === 'number' && Number.isInteger(raw.call_duration_seconds)
        ? raw.call_duration_seconds : null;
    const answer = label(raw.answer_status);
    const created = text(raw.date_created);
    if (!created || !Number.isFinite(utcMillis(created))) throw new Error('Invalid WhatConverts lead date.');
    const hasGclid = Boolean(text(raw.gclid) || landing?.hasGclid);
    const hasFbclid = Boolean(text(raw.fbclid) || landing?.hasFbclid);
    return {
        lead_id: leadId(raw),
        organization_id: scope.organizationId,
        client_id: scope.clientId,
        profile_id: scope.profileId,
        date_created: created,
        lead_date_pt: leadDatePt(created),
        lead_type: type as LeadType,
        lead_status: label(raw.lead_status),
        call_duration_seconds: duration,
        answer_status: answer,
        is_qualified_call: type === 'Phone Call' && duration !== null && duration >= 60 && answer === 'Answered',
        landing_host: landing?.host ?? null,
        landing_path: landing?.path ?? null,
        page_key: landing?.pageKey ?? null,
        lead_source: source ?? landing?.source ?? null,
        lead_medium: medium ?? landing?.medium ?? null,
        lead_campaign: campaign ?? landing?.campaign ?? null,
        channel_bucket: classifyChannel({ source, medium, campaign }, landing, { hasGclid, hasFbclid }),
        tracking_number: text(raw.tracking_number),
        phone_name: label(raw.phone_name),
        has_gclid: hasGclid,
        has_fbclid: hasFbclid,
        spam: false,
        duplicate: false,
        synced_at: syncedAt,
    };
}
export type LeadRow = NonNullable<ReturnType<typeof leadToRow>>;

export function mergeRanges(ranges: SyncWindow[], next: SyncWindow): SyncWindow[] {
    const merged: SyncWindow[] = [];
    for (const range of [...ranges, next].sort((a, b) => utcMillis(a.startDateIso) - utcMillis(b.startDateIso))) {
        const last = merged.at(-1);
        if (!last || utcMillis(range.startDateIso) > utcMillis(last.endDateIso)) merged.push({ ...range });
        else if (utcMillis(range.endDateIso) > utcMillis(last.endDateIso)) last.endDateIso = range.endDateIso;
    }
    return merged;
}

// Midnight in Los Angeles falls at 07:00Z or 08:00Z. Resolve each boundary
// independently so the spring and autumn transition days are 23 and 25 hours.
function midnight(day: string): number {
    const seven = Date.parse(day + 'T07:00:00Z');
    return pacific.format(seven) === day ? seven : seven + 3_600_000;
}

type PageLead = Pick<LeadRow, 'lead_id' | 'profile_id' | 'client_id' | 'organization_id' | 'page_key' | 'lead_date_pt' | 'lead_type' | 'is_qualified_call'>;
type State = Pick<LeadScope, 'organizationId' | 'clientId' | 'profileId'> & { syncStatus: SyncStatus; syncedRanges: SyncWindow[] };

/** Inclusive PT date windows. Only an entirely covered window on an OK profile starts at zero. */
export function aggregateWhatConvertsLeadsForPages(
    leads: readonly PageLead[], pageKeys: readonly string[], windows: BeforeAfterWindows, profile: State | null,
) {
    function covered(start: string, end: string) {
        if (profile?.syncStatus !== 'ok' || start > end) return false;
        const after = new Date(Date.parse(end + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
        const from = midnight(start);
        const to = midnight(after);
        return profile.syncedRanges.some(r => utcMillis(r.startDateIso) <= from && utcMillis(r.endDateIso) >= to);
    }
    const pre = covered(windows.preStart, windows.preEnd);
    const post = covered(windows.postStart, windows.postEnd);
    const empty = (complete: boolean) => complete ? { calls: 0, qualifiedCalls: 0, forms: 0, textMessages: 0 } : null;
    const totals = () => ({ pre: empty(pre), post: empty(post) });
    const pages = Object.fromEntries(pageKeys.map(key => [key, totals()]));
    const noLandingPage = totals();
    const client = totals();
    const seen = new Set<number>();
    for (const row of leads) {
        if (!profile || row.profile_id !== profile.profileId || row.client_id !== profile.clientId ||
            row.organization_id !== profile.organizationId || seen.has(row.lead_id)) continue;
        seen.add(row.lead_id);
        function count(bucket: ReturnType<typeof empty>) {
            if (!bucket) return;
            if (row.lead_type === 'Phone Call') {
                bucket.calls++;
                if (row.is_qualified_call) bucket.qualifiedCalls++;
            } else if (row.lead_type === 'Web Form') bucket.forms++;
            else if (row.lead_type === 'Text Message') bucket.textMessages++;
        }
        const page = row.page_key === null ? noLandingPage : pages[row.page_key];
        for (const target of [client, page]) {
            if (!target) continue;
            if (row.lead_date_pt >= windows.preStart && row.lead_date_pt <= windows.preEnd) count(target.pre);
            if (row.lead_date_pt >= windows.postStart && row.lead_date_pt <= windows.postEnd) count(target.post);
        }
    }
    return { pages, noLandingPage, client };
}
