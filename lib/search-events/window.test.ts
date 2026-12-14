import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DashboardChart } from '../../components/search-dashboard/DashboardChart.tsx';
import { gscChartSeries } from '../search-dashboard/model.ts';
import { parseGoogleStatusIncidents } from './google-status.ts';
import type { SearchEvent } from './model.ts';
import { chartEventMarkers } from './window.ts';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const events: SearchEvent[] = parseGoogleStatusIncidents(JSON.parse(readFileSync(new URL('./fixtures/incidents.json', import.meta.url), 'utf8')))!
    .map(row => ({ id: row.externalId, source: 'google_status', kind: row.kind, title: row.title, status: row.status, announcedAt: row.announcedAt, startedAt: row.startedAt, endedAt: row.endedAt, sourceUrl: row.sourceUrl, addedBy: null }));

function days(from: string, to: string): string[] {
    const out: string[] = [];
    for (let day = new Date(`${from}T00:00:00Z`); day.toISOString().slice(0, 10) <= to; day.setUTCDate(day.getUTCDate() + 1)) {
        out.push(day.toISOString().slice(0, 10));
    }
    return out;
}

test('a November chart shows the November core update and never the preannounced December one', () => {
    const markers = chartEventMarkers(events, days('2026-11-01', '2026-12-10'));
    assert.deepEqual(markers.map(marker => [marker.title, marker.from, marker.to]), [
        ['November 2026 core update', '2026-11-10', '2026-11-24'],
        ['December 2026 spam update', '2026-12-08', '2026-12-09'],
    ]);
    assert.equal(markers[0].note, 'Google’s November 2026 core update ran Nov 10 – 24, 2026 and is complete.');
    assert.equal(markers[0].google, true);
    assert.equal(markers[0].ongoing, false);
    assert.equal(markers.some(marker => marker.title === 'December 2026 core update'), false);
});

test('spans are clipped to the chart and a rolling-out event runs to the last day', () => {
    const rolling: SearchEvent = { ...events[1], id: 'rolling', status: 'rolling_out', startedAt: '2026-12-15T17:00:00Z', endedAt: null };
    assert.deepEqual(chartEventMarkers([rolling], days('2026-12-01', '2026-12-20')).map(marker => [marker.from, marker.to, marker.ongoing, marker.note]), [
        ['2026-12-15', '2026-12-20', true, 'Google started the December 2026 core update on Dec 15, 2026. It is still rolling out, so changes since then may not settle until it finishes.'],
    ]);
    const teamNote: SearchEvent = { ...events[0], id: 'note', source: 'manual', kind: 'gsc_data_issue', title: 'Search Console showed too few clicks', status: 'complete', startedAt: '2026-11-09T00:00:00Z', endedAt: '2026-11-11T00:00:00Z', sourceUrl: null, addedBy: 'Carlos Morones' };
    assert.deepEqual(chartEventMarkers([teamNote], days('2026-11-01', '2026-11-30')).map(marker => [marker.google, marker.note]), [
        [false, 'Search Console data problem: Search Console showed too few clicks (Nov 9 – 11, 2026).'],
    ]);
    assert.deepEqual(chartEventMarkers(events, days('2026-11-20', '2026-11-30')).map(marker => [marker.from, marker.to]), [['2026-11-20', '2026-11-24']]);
    assert.deepEqual(chartEventMarkers(events, days('2026-07-01', '2026-07-31')), []);
    assert.deepEqual(chartEventMarkers(events, []), []);
});

test('the chart lists each shaded event in plain English and draws nothing extra without events', () => {
    const points = days('2026-11-01', '2026-11-30').map((date, index) => ({ date, clicks: 10 + index, impressions: 100 + index }));
    const markers = chartEventMarkers(events, points.map(point => point.date));
    const html = renderToStaticMarkup(createElement(DashboardChart, { points, series: gscChartSeries({ clicks: true, impressions: true, position: false }), label: 'Search Console daily series', events: markers }));
    assert.match(html, /aria-label="Search events on this chart"/);
    assert.match(html, /November 2026 core update/);
    assert.match(html, /Google’s November 2026 core update ran Nov 10 – 24, 2026 and is complete\./);
    const plain = renderToStaticMarkup(createElement(DashboardChart, { points, series: gscChartSeries({ clicks: true, impressions: true, position: false }), label: 'Search Console daily series' }));
    assert.doesNotMatch(plain, /Search events on this chart/);
});
