import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gscPropertySelected, missingGscPropertyResponse } from './property-gate';

test('a missing GSC property is a successful empty response', async () => {
    const response = missingGscPropertyResponse({ start: '2026-09-01', end: '2026-09-07' });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.connected, false);
    assert.equal(body.error, 'Select a GSC property first');
    assert.equal(body.property, null);
});

test('integration status distinguishes no property, a selected property, and an unread status', async () => {
    const signal = new AbortController().signal;
    const none = await gscPropertySelected('org', 'client', signal, async () => Response.json({ integrations: [] }));
    const selected = await gscPropertySelected('org', 'client', signal, async () => Response.json({
        integrations: [{ service: 'gsc', syncStatus: 'active', selectedProperty: 'sc-domain:example.com' }],
    }));
    const unread = await gscPropertySelected('org', 'client', signal, async () => new Response('nope', { status: 500 }));
    assert.equal(none, false);
    assert.equal(selected, true);
    assert.equal(unread, null);
});

test('history and insights routes answer a missing property without a 400', () => {
    for (const path of [
        // The history GET handler lives in lib/gsc/history-read.ts; route.ts delegates to it.
        './history-read.ts',
        '../../app/api/integrations/google/gsc/insights/route.ts',
    ]) {
        const source = readFileSync(new URL(path, import.meta.url), 'utf8');
        assert.match(source, /missingGscPropertyResponse/);
        assert.equal(source.includes('Select a GSC property first'), false);
    }
});
