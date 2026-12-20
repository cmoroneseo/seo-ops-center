import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeResultUrl } from '@/lib/search-reporting/result-url';
import { aggregateWhatConvertsLeadsForPages, classifyChannel, landingPage, leadDatePt, leadToRow, mergeRanges } from './normalize';

const scope = {
    organizationId: 'org', clientId: 'client', profileId: 15,
    domain: 'https://www.Example.com/', hostAliases: ['offers.example.net'],
};
const at = '2026-07-01T07:00:00Z';
const base = { lead_type: 'Phone Call', lead_id: 1, date_created: at, call_duration_seconds: 60, answer_status: 'Answered' };
const map = (fields: Record<string, unknown>) => leadToRow({ ...base, ...fields }, scope, at);

test('canonical page keys join Tracked Pages while the attributed path keeps case and the actual host', () => {
    for (const [url, path, host] of [
        ['http://user:discard@WWW.Example.com/Cars/2017-Lexus%20RX///?x=private#fragment', '/Cars/2017-Lexus RX', 'example.com'],
        ['https://example.com/index.html', '/', 'example.com'],
        ['https://example.com/', '/', 'example.com'],
        ['https://offers.example.net/Services/index.php/', '/Services', 'offers.example.net'],
        ['https://www.offers.example.net/Blog/Article/', '/Blog/Article', 'offers.example.net'],
    ]) {
        const row = map({ landing_url: url, lead_url: 'https://example.com/wrong' })!;
        assert.equal(row.landing_path, path);
        assert.equal(row.landing_host, host);
        assert.equal(row.page_key, normalizeResultUrl('https://example.com' + path));
    }
});

test('only a missing landing URL can fall back to the client or alias, never a GHL widget', () => {
    const lead_url = 'https://example.com/Conversion';
    assert.equal(map({ lead_url })?.page_key, 'example.com/conversion');
    assert.equal(map({ landing_url: ' ', lead_url: 'https://offers.example.net/Landing' })?.page_key, 'example.com/landing');
    for (const raw of [
        {}, { lead_url: 'https://off.example.com' }, { landing_url: 'broken', lead_url },
        { landing_url: 'https://outside.com/path', lead_url }, { landing_url: 'ftp://example.com' },
        { lead_url: 'https://api.leadconnectorhq.com/widget/form/ID' },
    ]) assert.equal(map(raw)?.page_key, null);
    assert.equal(landingPage({ landing_url: 'https://api.leadconnectorhq.com/' },
        { ...scope, hostAliases: ['api.leadconnectorhq.com'] }), null);
});

test('channel precedence is paid, then GBP, then AI, then organic and search referrals', () => {
    const tags = { source: 'google', medium: 'organic', campaign: 'gbp_listing' };
    assert.equal(classifyChannel({ source: 'google', medium: 'organic' }, tags), 'gbp');
    assert.equal(classifyChannel({ source: 'facebook', medium: 'cpc' }, tags), 'paid');
    assert.equal(classifyChannel({ source: 'chatgpt.com', medium: 'referral' }, { medium: 'gbp' }), 'gbp');
    // Paid now outranks AI and GBP. chatgpt / paid used to bucket as ai.
    assert.equal(classifyChannel({ source: 'chatgpt', medium: 'paid' }), 'paid');
    assert.equal(classifyChannel({ source: 'chatgpt.com', medium: '(none)' }), 'ai');
    assert.equal(classifyChannel({ source: 'chatgpt.com', medium: 'gbp' }), 'gbp');
    assert.equal(classifyChannel({ source: 'gemini', medium: '(none)' }), 'ai');
    assert.equal(classifyChannel({ source: 'chatgpt.com', medium: 'referral' }, null, { hasGclid: true }), 'paid');
    assert.equal(classifyChannel({ source: 'google', medium: 'gbp' }, null, { hasFbclid: true }), 'paid');
    for (const [source, medium, channel] of [
        ['chatgpt.com', 'gbp', 'gbp'], ['Google', 'GBP', 'gbp'], ['GMB', 'organic', 'gbp'],
        ['google', 'organic', 'organic'], ['bing', 'organic', 'organic'], ['yahoo', 'organic', 'organic'],
        ['google', 'CPC', 'paid'], ['bing', 'ppc', 'paid'], ['fb', 'paid social', 'paid'], ['ig', '(none)', 'paid'],
        ['meta', 'paid', 'paid'], ['google', 'paid_search', 'paid'], ['google', 'display', 'paid'],
        ['google', 'cpm', 'paid'], ['fb', 'paidsocial', 'paid'], ['(direct)', '(none)', 'direct'],
        ['example.org', 'referral', 'referral'], ['notchatgpt.com', 'referral', 'referral'],
        ['brave.com.example.org', 'referral', 'referral'], ['something', 'organic', 'other'],
    ]) assert.equal(classifyChannel({ source, medium }), channel, source);
    for (const source of ['chatgpt.com', 'perplexity.ai', 'gemini', 'claude.ai', 'copilot.microsoft.com']) {
        assert.equal(classifyChannel({ source, medium: 'referral' }), 'ai');
    }
    for (const source of ['duckduckgo.com', 'noai.duckduckgo.com', 'search.brave.com', 'ecosia.org', 'startpage.com', 'search.nortonsafesearch.com']) {
        assert.equal(classifyChannel({ source, medium: 'referral' }), 'organic');
    }
});

test('allowlist strips sensitive keys and values, query strings and click IDs', () => {
    const pii = ['recording', 'play_recording', 'call_transcription', 'caller_name', 'caller_number', 'contact_email_address',
        'contact_phone_number', 'phone_number', 'email_address', 'message', 'ip_address', 'lead_analysis', 'additional_fields',
        'contact_name', 'destination_number', 'custom_fields', 'mapped_fields', 'lead_url', 'gclid', 'fbclid'];
    const raw = Object.fromEntries(pii.map(key => [key, 'sensitive-' + key]));
    const row = map({
        ...raw, tracking_number: '5550000000', phone_name: 'Business line',
        landing_url: 'https://example.com/Help?utm_source=google&utm_medium=organic&utm_campaign=gbp_listing&gclid=sensitive-1&fbclid=sensitive-2&email=sensitive-3#sensitive-4',
    })!;
    for (const key of [...pii, 'landing_url']) assert.ok(!Object.hasOwn(row, key));
    assert.doesNotMatch(JSON.stringify(row), /sensitive/);
    assert.equal(row.tracking_number, '5550000000');
    assert.equal(row.phone_name, 'Business line');
    assert.equal(row.has_gclid && row.has_fbclid, true);
    // Click IDs now classify as paid even when gbp_listing tags are present.
    assert.equal(row.channel_bucket, 'paid');
    assert.equal(row.lead_campaign, 'gbp_listing');
    const queryOnly = map({ landing_url: 'https://example.com/?gclid=x&fbclid=y&utm_campaign=a%40example.com' })!;
    assert.equal(queryOnly.has_gclid && queryOnly.has_fbclid, true);
    assert.equal(queryOnly.channel_bucket, 'paid');
    assert.equal(queryOnly.lead_campaign, null);
    assert.equal(map({ lead_source: 'chatgpt.com', lead_medium: 'paid', gclid: 'click' })?.channel_bucket, 'paid');
    assert.equal(map({ lead_source: 'chatgpt.com', lead_medium: '(none)' })?.channel_bucket, 'ai');
    assert.equal(map({ landing_url: 'https://example.com/a%40example.com' })?.page_key, null);
});

test('count Repeat regardless of quotable, exclude spam, duplicates, incomplete and unsupported leads', () => {
    for (const fields of [{ spam: true }, { duplicate: true }, { lead_state: 'In Progress' }, { lead_type: 'Event' }, { lead_type: 'Email' }]) {
        assert.equal(map(fields), null);
    }
    for (const quotable of ['Not Set', 'Yes', 'No']) assert.equal(map({ lead_status: 'Repeat', quotable })?.lead_status, 'Repeat');
    assert.equal(map({})?.is_qualified_call, true);
    assert.equal(map({ call_duration_seconds: 59 })?.is_qualified_call, false);
    assert.equal(map({ call_duration_seconds: 61, answer_status: 'Call Canceled' })?.is_qualified_call, false);
    assert.equal(map({ lead_type: 'Web Form' })?.is_qualified_call, false);
    assert.equal(map({ lead_type: 'Text Message' })?.is_qualified_call, false);
});

test('PST and PDT midnight boundaries differ by an hour', () => {
    assert.equal(leadDatePt('2026-01-01T07:59:59Z'), '2025-12-31');
    assert.equal(leadDatePt('2026-01-01T08:00:00Z'), '2026-01-01');
    assert.equal(leadDatePt('2026-07-01T06:59:59Z'), '2026-06-30');
    assert.equal(leadDatePt(at), '2026-07-01');
});

const key = 'example.com/';
const windows = { preStart: '2026-06-30', preEnd: '2026-06-30', postStart: '2026-07-01', postEnd: '2026-07-01' };
const before = { startDateIso: '2026-06-30T07:00:00Z', endDateIso: at };
const after = { startDateIso: at, endDateIso: '2026-07-02T07:00:00Z' };
const state = { ...scope, syncStatus: 'ok' as const, syncedRanges: mergeRanges([after], before) };

test('missing, failed, invalid, never synced and partial windows are unknown, including the unattributed bucket', () => {
    for (const status of [null, 'error', 'never_synced', 'invalid_profile_410'] as const) {
        const result = aggregateWhatConvertsLeadsForPages([map({})!], [key], windows, status && { ...state, syncStatus: status });
        for (const totals of [result.pages[key], result.client, result.noLandingPage]) {
            assert.deepEqual(totals, { pre: null, post: null });
        }
    }
    const ranges = mergeRanges([before], { ...after, startDateIso: '2026-07-01T07:00:01Z' });
    const result = aggregateWhatConvertsLeadsForPages([], [key], windows, { ...state, syncedRanges: ranges });
    assert.equal(result.pages[key].pre?.calls, 0);
    assert.equal(result.pages[key].post, null);
});

test('covered PT windows count each lead once in the right page and client, including unattributed leads only in client totals', () => {
    assert.equal(state.syncedRanges.length, 1);
    const landing_url = 'https://example.com/';
    const call = map({ landing_url, date_created: '2026-07-01T06:59:59Z' })!;
    const result = aggregateWhatConvertsLeadsForPages([
        call, call, map({ landing_url, lead_id: 2, answer_status: 'Call Canceled' })!,
        map({ landing_url, lead_id: 3, lead_type: 'Web Form' })!, map({ landing_url, lead_id: 4, lead_type: 'Text Message' })!,
        map({ lead_id: 5 })!, map({ lead_id: 6, landing_url: 'https://example.com/untracked' })!,
        { ...call, lead_id: 7, profile_id: 88 }, { ...call, lead_id: 8, organization_id: 'foreign' },
    ], [key, 'example.com/empty'], windows, state);
    assert.deepEqual(result.pages[key].pre, { calls: 1, qualifiedCalls: 1, forms: 0, textMessages: 0 });
    assert.deepEqual(result.pages[key].post, { calls: 1, qualifiedCalls: 0, forms: 1, textMessages: 1 });
    assert.equal(result.noLandingPage.post?.calls, 1);
    assert.equal(result.client.post?.calls, 3);
    assert.equal(result.pages['example.com/empty'].post?.calls, 0);
});

test('coverage resolves both boundaries of 23-hour and 25-hour Pacific days', () => {
    const ranges = [
        { startDateIso: '2026-03-08T08:00:00Z', endDateIso: '2026-03-09T07:00:00Z' },
        { startDateIso: '2026-11-01T07:00:00Z', endDateIso: '2026-11-02T08:00:00Z' },
    ];
    const days = { preStart: '2026-03-08', preEnd: '2026-03-08', postStart: '2026-11-01', postEnd: '2026-11-01' };
    const totals = aggregateWhatConvertsLeadsForPages([], [key], days, { ...state, syncedRanges: ranges }).client;
    assert.equal(totals.pre?.forms, 0);
    assert.equal(totals.post?.forms, 0);
    ranges[1].endDateIso = '2026-11-02T07:59:59Z';
    assert.equal(aggregateWhatConvertsLeadsForPages([], [key], days, { ...state, syncedRanges: ranges }).client.post, null);
});
