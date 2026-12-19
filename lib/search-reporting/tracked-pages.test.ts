import assert from 'node:assert/strict';
import test from 'node:test';

import {
    MEASUREMENT_WINDOWS,
    PAGE_TYPES,
    beforeAfterWindows,
    coverageLabel,
    eachDate,
    historySpan,
    isPageType,
    metricLift,
    normalizeClientDomain,
    normalizeTrackedUrl,
    pageKeyOnDomain,
    positionChange,
    resolveClientDomain,
    windowTotals,
    type TrackedDailyRow,
} from './tracked-pages';
import { buildTrackedDaily } from './tracked-pages-load';

test('the canonical page type list includes the original four types and the four added types', () => {
    assert.deepEqual([...PAGE_TYPES], [
        'Service page',
        'City page',
        'Category page',
        'Hub page',
        'Product page',
        'Landing page',
        'Blog post',
        'Other',
    ]);
    for (const pageType of PAGE_TYPES) assert.equal(isPageType(pageType), true);
    assert.equal(isPageType('Homepage'), false);
    assert.equal(isPageType('service_page'), false);
    assert.equal(isPageType(''), false);
    assert.equal(isPageType(null), false);
});

test('client domains normalize from stored hosts, URL-prefix properties, and sc-domain properties', () => {
    assert.equal(normalizeClientDomain('https://www.12voltpower.com/'), '12voltpower.com');
    assert.equal(normalizeClientDomain('12voltpower.com'), '12voltpower.com');
    assert.equal(normalizeClientDomain('sc-domain:example.com'), 'example.com');
    assert.equal(resolveClientDomain(null, 'https://www.12voltpower.com/'), '12voltpower.com');
    assert.equal(resolveClientDomain('', 'sc-domain:12voltpower.com'), '12voltpower.com');
    assert.equal(resolveClientDomain(null, null), null);
});

test('page keys stay on the client host and accept www or scheme variants', () => {
    const domain = '12voltpower.com';
    assert.equal(pageKeyOnDomain(normalizeTrackedUrl('https://www.12voltpower.com/inverter-chargers/'), domain), true);
    assert.equal(pageKeyOnDomain(normalizeTrackedUrl('http://12voltpower.com/inverter-chargers'), domain), true);
    assert.equal(pageKeyOnDomain(normalizeTrackedUrl('https://blog.12voltpower.com/inverter-chargers'), domain), false);
    assert.equal(pageKeyOnDomain(normalizeTrackedUrl('https://other.example/inverter-chargers'), domain), false);
});

test('measurement windows include 14, 30, 60, and 90 days', () => {
    assert.deepEqual([...MEASUREMENT_WINDOWS], [14, 30, 60, 90]);
    const windows = beforeAfterWindows('2026-10-15', 14);
    assert.deepEqual(windows, {
        preStart: '2026-10-01',
        preEnd: '2026-10-14',
        postStart: '2026-10-15',
        postEnd: '2026-10-28',
    });
    assert.equal(eachDate(windows!.postStart, windows!.postEnd).includes('2026-10-15'), true);
    assert.equal(eachDate(windows!.preStart, windows!.preEnd).includes('2026-10-15'), false);
});

test('before vs after totals, lift, and position treat the event date as post-edit', () => {
    const daily = new Map<string, TrackedDailyRow>([
        ['2026-10-13', { date: '2026-10-13', clicks: 4, impressions: 40, position: 8 }],
        ['2026-10-14', { date: '2026-10-14', clicks: 6, impressions: 60, position: 6 }],
        ['2026-10-15', { date: '2026-10-15', clicks: 10, impressions: 50, position: 4 }],
        ['2026-10-16', { date: '2026-10-16', clicks: 10, impressions: 50, position: 5 }],
    ]);
    const windows = beforeAfterWindows('2026-10-15', 2)!;
    const pre = windowTotals(daily, eachDate(windows.preStart, windows.preEnd));
    const post = windowTotals(daily, eachDate(windows.postStart, windows.postEnd));
    assert.equal(pre.clicks, 10);
    assert.equal(post.clicks, 20);
    assert.equal(pre.impressions, 100);
    assert.equal(post.impressions, 100);
    assert.equal(pre.position, 6.8);
    assert.equal(post.position, 4.5);
    assert.equal(metricLift(pre.clicks, post.clicks).label, '+100%');
    assert.equal(positionChange(pre.position, post.position).label, '+2.3 better');
});

test('zero pre-edit clicks show New instead of a percent lift, and partial windows keep exact coverage', () => {
    assert.equal(metricLift(0, 12).label, 'New');
    assert.equal(metricLift(0, 0).label, '—');
    assert.equal(metricLift(null, 4).label, '—');
    const daily = new Map<string, TrackedDailyRow>(
        eachDate('2026-10-15', '2026-10-26').map(date => [date, { date, clicks: 1, impressions: 10, position: 5 }]),
    );
    const post = windowTotals(daily, eachDate('2026-10-15', '2026-10-28'));
    assert.equal(post.presentDays, 12);
    assert.equal(post.expectedDays, 14);
    assert.equal(post.complete, false);
    assert.equal(coverageLabel(post.presentDays, post.expectedDays), '12 of 14 days');
});

test('imported days without a page row are zeros, while missing or incomplete days stay gaps', () => {
    const daily = buildTrackedDaily({
        pageKeys: ['example.com/inverters'],
        days: [
            { id: 'd1', date: '2026-10-01', isIncomplete: false, pageLimited: false },
            { id: 'd2', date: '2026-10-02', isIncomplete: false, pageLimited: false },
            { id: 'd3', date: '2026-10-03', isIncomplete: true, pageLimited: false },
        ],
        facts: [
            { dayId: 'd1', page: 'https://www.example.com/inverters/', clicks: 3, impressions: 30, position: 4, surface: 'organic' },
            { dayId: 'd1', page: 'https://example.com/inverters', clicks: 1, impressions: 10, position: 8, surface: 'organic' },
        ],
    });
    assert.deepEqual(daily['example.com/inverters'], [
        { date: '2026-10-01', clicks: 4, impressions: 40, position: 5 },
        { date: '2026-10-02', clicks: 0, impressions: 0, position: null },
    ]);
    const totals = windowTotals(
        new Map(daily['example.com/inverters']!.map(row => [row.date, row])),
        eachDate('2026-10-01', '2026-10-04'),
    );
    assert.equal(totals.clicks, 4);
    assert.equal(totals.presentDays, 2);
    assert.equal(coverageLabel(totals.presentDays, totals.expectedDays), '2 of 4 days');
});

test('history span reaches 90 days before the earliest event date', () => {
    assert.deepEqual(historySpan('2026-12-19', ['2026-10-15']), { start: '2026-07-17', end: '2026-12-19' });
});
