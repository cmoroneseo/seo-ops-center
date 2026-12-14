import test from 'node:test';
import assert from 'node:assert/strict';
import { loadHistory, type HistoryResponse } from '@/lib/gsc/insights.ts';
import {
    mergeSavedSearchConsole,
    NO_SAVED_DATA,
    NOTHING_REQUESTED,
    savedSearchConsoleNote,
} from './freshness.ts';
import { loadCampaignMeasurement, type CampaignLoadDeps } from './load.ts';

const TODAY = '2026-12-13';
const NOW = new Date('2026-12-13T20:00:00Z');

test('freshness note: empty saved data says so and never shows a number', () => {
    const note = savedSearchConsoleNote({ empty: true, latestDataDate: null, lastSyncedAt: '2026-12-12T18:00:00Z' }, TODAY);
    assert.deepEqual(note, {
        tone: 'empty',
        text: 'No saved Search Console data yet. Nothing is requested from Google while you view this page.',
    });
    assert.equal(NO_SAVED_DATA, note?.text);
    assert.doesNotMatch(note!.text, /\d/);
});

test('freshness note: current saved data names the last sync date in Pacific time', () => {
    // 03:00 UTC on Dec 12 is still Dec 11 in Pacific time.
    const note = savedSearchConsoleNote({ empty: false, latestDataDate: '2026-12-10', lastSyncedAt: '2026-12-12T03:00:00Z' }, TODAY);
    assert.deepEqual(note, {
        tone: 'current',
        text: `Data as of last sync (Dec 11, 2026). ${NOTHING_REQUESTED}`,
    });
});

test('freshness note: without a recorded sync it falls back to the latest saved day', () => {
    const note = savedSearchConsoleNote({ empty: false, latestDataDate: '2026-12-10', lastSyncedAt: null }, TODAY);
    assert.equal(note?.text, `Data as of the latest saved day (Dec 10, 2026). ${NOTHING_REQUESTED}`);
    const bad = savedSearchConsoleNote({ empty: false, latestDataDate: '2026-12-10', lastSyncedAt: 'not a date' }, TODAY);
    assert.equal(bad?.text, note?.text);
});

test('freshness note: stale saved data says newer days are not saved yet', () => {
    const note = savedSearchConsoleNote({ empty: false, latestDataDate: '2026-11-20', lastSyncedAt: '2026-11-23T18:00:00Z' }, TODAY);
    assert.equal(note?.tone, 'stale');
    assert.equal(note?.text, `Data as of last sync (Nov 23, 2026). Latest saved day is Nov 20, 2026; newer days are not saved yet. ${NOTHING_REQUESTED}`);
    // Four days back is Google's normal delay, not stale.
    assert.equal(savedSearchConsoleNote({ empty: false, latestDataDate: '2026-12-09', lastSyncedAt: null }, TODAY)?.tone, 'current');
    assert.equal(savedSearchConsoleNote({ empty: false, latestDataDate: '2026-12-08', lastSyncedAt: null }, TODAY)?.tone, 'stale');
});

test('freshness note: nothing when the read was not saved-only (Classic)', () => {
    assert.equal(savedSearchConsoleNote(undefined, TODAY), null);
});

test('freshness merge: latest date and sync win, empty only when every window is empty', () => {
    assert.equal(mergeSavedSearchConsole([undefined, undefined]), undefined);
    assert.deepEqual(mergeSavedSearchConsole([
        { empty: true, latestDataDate: null, lastSyncedAt: null },
        { empty: false, latestDataDate: '2026-11-10', lastSyncedAt: '2026-11-12T00:00:00Z' },
        undefined,
    ]), { empty: false, latestDataDate: '2026-11-10', lastSyncedAt: '2026-11-12T00:00:00Z' });
    assert.deepEqual(mergeSavedSearchConsole([
        { empty: true, latestDataDate: null, lastSyncedAt: null },
        { empty: true, latestDataDate: null, lastSyncedAt: null },
    ]), { empty: true, latestDataDate: null, lastSyncedAt: null });
});

function historyPage(over: Partial<HistoryResponse> = {}): HistoryResponse {
    return {
        property: 'sc-domain:example.test', start: '2026-11-13', end: '2026-12-13', grain: 'property',
        days: [], missingDates: [], rows: [], nextOffset: null, coverageNote: '', ...over,
    };
}

test('loadHistory adds savedOnly=1 to every page only when asked; the default URL is unchanged', async () => {
    const signal = new AbortController().signal;
    const range = { start: '2026-11-13', end: '2026-12-13' };
    for (const savedOnly of [true, false]) {
        const urls: string[] = [];
        let call = 0;
        const request = (async (input: RequestInfo | URL) => {
            urls.push(String(input));
            call += 1;
            const rows = [{ id: call, dayId: 'd', page: '', query: '', clicks: 1, impressions: 1, position: 1 }];
            return Response.json(historyPage({ rows, nextOffset: call === 1 ? 500 : null }));
        }) as typeof fetch;
        if (savedOnly) await loadHistory('client-a', range, 'property', signal, request, { savedOnly: true });
        else await loadHistory('client-a', range, 'property', signal, request);
        const base = '/api/integrations/google/gsc/history?clientId=client-a&start=2026-11-13&end=2026-12-13&grain=property';
        assert.deepEqual(urls, savedOnly ? [
            `${base}&offset=0&savedOnly=1`,
            `${base}&offset=500&property=sc-domain%3Aexample.test&savedOnly=1`,
        ] : [
            `${base}&offset=0`,
            `${base}&offset=500&property=sc-domain%3Aexample.test`,
        ]);
    }
});

function recordingDeps(saved: Partial<HistoryResponse>) {
    const calls: unknown[][] = [];
    const deps: CampaignLoadDeps = {
        async loadHistory(...args: unknown[]) {
            calls.push(args);
            const [, range, grain] = args as [string, { start: string; end: string }, 'property' | 'page'];
            return { ...historyPage({ ...range, grain }), ...(args.length > 4 ? saved : {}), truncated: false };
        },
        async fetchIntegrations() { return { gsc: true, failed: false }; },
        async readGbp() { return []; },
        async readApprovals() { return 0; },
    };
    return { deps, calls };
}

test('campaign loader: saved-only marks every history read and reports freshness', async () => {
    const { deps, calls } = recordingDeps({ savedOnly: true, empty: true, latestDataDate: null, lastSyncedAt: '2026-12-12T18:00:00Z' });
    const result = await loadCampaignMeasurement({
        organizationId: 'org', clientId: 'client', signal: new AbortController().signal, now: NOW, savedOnly: true,
    }, deps);
    assert.equal(calls.length, 4, 'two windows, property and page');
    for (const args of calls) assert.deepEqual(args.slice(4), [undefined, { savedOnly: true }]);
    assert.deepEqual(result.savedSearchConsole, { empty: true, latestDataDate: null, lastSyncedAt: '2026-12-12T18:00:00Z' });
    assert.equal(result.gsc.clicks, null, 'no saved rows is not zero clicks');
    assert.equal(result.gsc.clicksLabel, '—');
});

test('campaign loader: Classic keeps its four-argument history call and has no freshness field', async () => {
    const { deps, calls } = recordingDeps({});
    const result = await loadCampaignMeasurement({
        organizationId: 'org', clientId: 'client', signal: new AbortController().signal, now: NOW,
    }, deps);
    assert.equal(calls.length, 4);
    for (const args of calls) assert.equal(args.length, 4);
    assert.equal('savedSearchConsole' in result, false);
});

test('campaign loader: saved-only with no property selected makes no history request', async () => {
    const { deps, calls } = recordingDeps({});
    deps.fetchIntegrations = async () => ({ gsc: false, failed: false });
    const result = await loadCampaignMeasurement({
        organizationId: 'org', clientId: 'client', signal: new AbortController().signal, now: NOW, savedOnly: true,
    }, deps);
    assert.equal(calls.length, 0);
    assert.equal(result.savedSearchConsole, undefined);
});
