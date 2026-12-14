import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SearchEventsCard } from '../../components/settings/SearchEventsSettings.tsx';
import { parseGoogleStatusIncidents } from './google-status.ts';
import type { SearchEvent } from './model.ts';
import { eventDates } from './present.ts';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const google: SearchEvent[] = parseGoogleStatusIncidents(JSON.parse(readFileSync(new URL('./fixtures/incidents.json', import.meta.url), 'utf8')))!
    .slice(0, 3)
    .map(row => ({ id: row.externalId, source: 'google_status', kind: row.kind, title: row.title, status: row.status, announcedAt: row.announcedAt, startedAt: row.startedAt, endedAt: row.endedAt, sourceUrl: row.sourceUrl, addedBy: null }));
const note: SearchEvent = {
    id: 'note', source: 'manual', kind: 'gsc_data_issue', title: 'Search Console data delay', status: 'rolling_out',
    announcedAt: null, startedAt: '2026-11-09T00:00:00Z', endedAt: null, sourceUrl: null, addedBy: 'Carlos Morones',
};
const ok = async () => true;

function render(canEdit: boolean) {
    return renderToStaticMarkup(createElement(SearchEventsCard, {
        events: [...google, note], canEdit, notice: null, error: null, busy: false, onAdd: ok, onSave: ok, onDelete: ok,
    }));
}

test('the list shows Google events in plain English and a preannounced update as not started', () => {
    const html = render(true);
    assert.match(html, />Search events</);
    assert.match(html, /December 2026 core update/);
    assert.match(html, /Not started yet/);
    assert.match(html, />Announced</);
    assert.match(html, />Complete</);
    assert.match(html, /Added automatically from Google/);
    assert.match(html, /Added by Carlos Morones/);
    assert.match(html, />CM</);
    assert.match(html, /Since Nov 9, 2026/);
    assert.match(html, />Ongoing</);
    assert.match(html, /Nov 10 – 24, 2026/);
    // One "Add event" button; the form only opens when it is pressed.
    assert.equal((html.match(/>Add event</g) ?? []).length, 1);
    assert.doesNotMatch(html, /What happened/);
    // Only the team note has a menu that can be used.
    assert.equal((html.match(/aria-label="More for [^"]+" aria-expanded="false" class="rounded-md p-1 text-muted-foreground hover:bg-muted"/g) ?? []).length, 1);
    assert.match(html, /An update that’s only announced never shows on a chart/);
    const text = html.replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(text, /core_update|gsc_data_issue|rolling_out|GSC\b/);
    assert.equal(/^\s*\d+\.\s/m.test(text), false);
});

test('viewers get the same list with no inputs', () => {
    const html = render(false);
    assert.match(html, /December 2026 core update/);
    assert.doesNotMatch(html, />Add event</);
    assert.doesNotMatch(html, /aria-expanded="false" class="rounded-md p-1 text-muted-foreground hover:bg-muted"/);
});

test('the settings page shows a Search events tab only while the flag is on', () => {
    const page = readFileSync(new URL('../../app/(dashboard)/settings/page.tsx', import.meta.url), 'utf8');
    assert.match(page, /\{searchEvents\.data\?\.enabled && \(/);
    assert.match(page, /<SearchEventsSettings organizationId=\{organization\.id\} list=\{searchEvents\} \/>/);
    const component = readFileSync(new URL('../../components/settings/SearchEventsSettings.tsx', import.meta.url), 'utf8');
    assert.match(component, /if \(!data\?\.enabled\) return null;/);
});

test('dates read as calendar days', () => {
    assert.equal(eventDates({ startedAt: '2026-11-10T18:07:10Z', endedAt: '2026-11-24T14:03:00Z' }), 'Nov 10 – 24, 2026');
    assert.equal(eventDates({ startedAt: '2025-12-11T17:25:00Z', endedAt: '2026-01-02T00:00:00Z' }), 'Dec 11, 2025 – Jan 2, 2026');
    assert.equal(eventDates({ startedAt: '2026-02-25T03:55:00Z', endedAt: '2026-02-25T04:10:00Z' }), 'Feb 25, 2026');
    assert.equal(eventDates({ startedAt: null, endedAt: null }), 'Not started yet');
});
