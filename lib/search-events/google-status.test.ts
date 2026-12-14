import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    deriveIncidentTimeline,
    fetchGoogleStatus,
    GOOGLE_STATUS_ATOM_URL,
    GOOGLE_STATUS_JSON_URL,
    parseGoogleStatusAtom,
    parseGoogleStatusIncidents,
    type GoogleEventRow,
} from './google-status.ts';

// Recorded from https://status.search.google.com on Dec 13, 2026.
const incidentsText = readFileSync(new URL('./fixtures/incidents.json', import.meta.url), 'utf8');
const atomText = readFileSync(new URL('./fixtures/feed.atom', import.meta.url), 'utf8');

function rows(): GoogleEventRow[] {
    const parsed = parseGoogleStatusIncidents(JSON.parse(incidentsText));
    assert.ok(parsed);
    return parsed;
}

function byTitle(title: string): GoogleEventRow {
    const row = rows().find(item => item.title === title);
    assert.ok(row, title);
    return row;
}

test('every recorded incident parses into one row keyed by its Google id', () => {
    const parsed = rows();
    assert.equal(parsed.length, 12);
    assert.equal(new Set(parsed.map(row => row.externalId)).size, 12);
    assert.ok(parsed.every(row => row.sourceUrl.startsWith('https://status.search.google.com/incidents/')));
});

test('the preannounced December 2026 core update is announced with no start date', () => {
    const row = byTitle('December 2026 core update');
    assert.equal(row.kind, 'core_update');
    assert.equal(row.status, 'announced');
    assert.equal(row.startedAt, null);
    assert.equal(row.endedAt, null);
    // Google's begin is the preannouncement, kept only as the announcement date.
    assert.equal(row.announcedAt, '2026-11-24T15:02:00.000Z');
});

test('a finished core update starts at its Released update, not at begin', () => {
    const row = byTitle('November 2026 core update');
    assert.deepEqual(
        { kind: row.kind, status: row.status, startedAt: row.startedAt, endedAt: row.endedAt },
        { kind: 'core_update', status: 'complete', startedAt: '2026-11-10T18:07:10.000Z', endedAt: '2026-11-24T14:03:00.000Z' },
    );
    const december2025 = byTitle('December 2025 core update');
    assert.equal(december2025.status, 'complete');
    assert.ok(december2025.startedAt && december2025.startedAt >= december2025.announcedAt!);
});

test('spam, Discover and serving incidents get plain kinds', () => {
    const spam = byTitle('December 2026 spam update');
    assert.equal(spam.kind, 'spam_update');
    assert.equal(spam.status, 'complete');
    assert.equal(byTitle('February 2026 Discover update').kind, 'other_ranking_update');
    const serving = byTitle('Serving was experiencing an issue');
    assert.deepEqual(
        { kind: serving.kind, status: serving.status, startedAt: serving.startedAt },
        { kind: 'search_outage', status: 'complete', startedAt: '2026-02-25T03:55:00.000Z' },
    );
});

test('a Released update with no end is rolling out from the Released time', () => {
    const timeline = deriveIncidentTimeline({
        service_name: 'Ranking',
        begin: '2026-11-24T15:02:00.000Z',
        end: null,
        most_recent_update: { when: '2026-12-15T17:00:00.000Z', text: 'Released the December 2026 core update.', status: 'SERVICE_INFORMATION' },
        updates: [
            { when: '2026-12-15T17:00:00.000Z', text: 'Released the December 2026 core update. The rollout may take up to 2 weeks to complete.', status: 'SERVICE_INFORMATION' },
            { when: '2026-11-24T15:03:11.000Z', text: 'Preannounced the December 2026 core update.', status: 'SERVICE_INFORMATION' },
        ],
    });
    assert.deepEqual(timeline, { status: 'rolling_out', startedAt: '2026-12-15T17:00:00.000Z', endedAt: null });
});

test('unknown wording on a ranking incident stays announced', () => {
    const timeline = deriveIncidentTimeline({
        service_name: 'Ranking',
        begin: '2026-12-01T00:00:00.000Z',
        end: null,
        most_recent_update: { when: '2026-12-01T00:00:00.000Z', text: 'We are aware of reports about ranking.', status: 'SERVICE_INFORMATION' },
        updates: [{ when: '2026-12-01T00:00:00.000Z', text: 'We are aware of reports about ranking.', status: 'SERVICE_INFORMATION' }],
    });
    assert.deepEqual(timeline, { status: 'announced', startedAt: null, endedAt: null });
});

test('a payload in a new shape is rejected instead of half-read', () => {
    assert.equal(parseGoogleStatusIncidents({ incidents: [] }), null);
    const broken = JSON.parse(incidentsText) as Record<string, unknown>[];
    delete broken[0].updates;
    assert.equal(parseGoogleStatusIncidents(broken), null);
});

test('the Atom feed marks the resolved spam update finished at its last update', () => {
    const changes = parseGoogleStatusAtom(atomText);
    assert.deepEqual(changes, [{ change: 'complete', externalId: 'heo3hA3QQ3rnMjqxFW5z', endedAt: '2026-12-09T12:43:26.000Z' }]);
    assert.equal(parseGoogleStatusAtom('<html></html>'), null);
});

test('the Atom feed starts a Released update at the entry time', () => {
    const entry = (title: string, text: string, updated: string, id: string) => `<entry><title>${title}</title>
<link href="https://status.search.google.com/incidents/abc" rel="alternate" type="text/html"></link>
<id>tag:status.search.google.com,2026:feed:abc.${id}</id><updated>${updated}</updated>
<summary type="html">&lt;div class="x__status-update-text"&gt;&lt;p&gt;${text}&lt;/p&gt;&lt;/div&gt;&lt;hr&gt;&lt;p&gt;Affected products: Ranking&lt;/p&gt;</summary></entry>`;
    const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
${entry('UPDATE: December 2026 core update', 'Released the December 2026 core update.', '2026-12-15T17:00:00+00:00', 'b')}
${entry('December 2026 core update', 'Preannounced the December 2026 core update.', '2026-11-24T15:03:11+00:00', 'a')}
</feed>`;
    const changes = parseGoogleStatusAtom(xml);
    assert.equal(changes?.length, 1);
    const change = changes![0];
    assert.equal(change.change, 'start');
    assert.ok(change.change === 'start');
    assert.equal(change.row.title, 'December 2026 core update');
    assert.equal(change.row.status, 'rolling_out');
    assert.equal(change.row.startedAt, '2026-12-15T17:00:00.000Z');
});

test('fetch reads JSON first and falls back to Atom when JSON fails', async () => {
    const seen: string[] = [];
    const ok = await fetchGoogleStatus(async url => {
        seen.push(String(url));
        return new Response(incidentsText, { status: 200 });
    });
    assert.equal(ok.ok && ok.source, 'json');
    assert.deepEqual(seen, [GOOGLE_STATUS_JSON_URL]);

    const fallback = await fetchGoogleStatus(async url => String(url) === GOOGLE_STATUS_ATOM_URL
        ? new Response(atomText, { status: 200 })
        : new Response('[{"id":1}]', { status: 200 }));
    assert.equal(fallback.ok && fallback.source, 'atom');

    const down = await fetchGoogleStatus(async () => new Response('', { status: 503 }));
    assert.deepEqual(down, { ok: false, error: 'Google Search Status Dashboard could not be read.' });
});
