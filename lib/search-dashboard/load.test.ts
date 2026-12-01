import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSearchDashboard } from './load';

function installFetch(handler: (url: string) => Response | Promise<Response>) {
    const urls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        return handler(url);
    }) as typeof fetch;
    return {
        urls,
        restore() {
            globalThis.fetch = original;
        },
    };
}

const historyBody = {
    property: 'sc-domain:example.com',
    start: '2026-09-01',
    end: '2026-10-28',
    grain: 'property',
    days: [],
    missingDates: [],
    rows: [],
    nextOffset: null,
    coverageNote: '',
};

test('an unconnected client does not request GSC history', async () => {
    const fetchMock = installFetch(url => {
        if (url.includes('/api/integrations/status')) return Response.json({ integrations: [] });
        if (url.includes('/api/search/bing')) return Response.json({ enabled: false });
        return Response.json({ error: 'unexpected' }, { status: 500 });
    });
    try {
        const data = await loadSearchDashboard({
            organizationId: 'org',
            clientId: 'client',
            signal: new AbortController().signal,
            now: new Date('2026-10-29T20:00:00Z'),
        });
        assert.equal(data.gscConnected, false);
        assert.equal(data.gscError, '');
        assert.equal(fetchMock.urls.some(url => url.includes('/gsc/history')), false);
        assert.equal(fetchMock.urls.some(url => url.includes('/integrations/status')), true);
    } finally {
        fetchMock.restore();
    }
});

test('a selected GSC property still requests history', async () => {
    const fetchMock = installFetch(url => {
        if (url.includes('/api/integrations/status')) {
            return Response.json({
                integrations: [{ service: 'gsc', syncStatus: 'active', selectedProperty: 'sc-domain:example.com' }],
            });
        }
        if (url.includes('/gsc/history')) return Response.json(historyBody);
        if (url.includes('/api/search/bing')) return Response.json({ enabled: false });
        return Response.json({ error: 'unexpected' }, { status: 500 });
    });
    try {
        const data = await loadSearchDashboard({
            organizationId: 'org',
            clientId: 'client',
            signal: new AbortController().signal,
            now: new Date('2026-10-29T20:00:00Z'),
        });
        assert.equal(data.gscError, '');
        assert.equal(fetchMock.urls.some(url => url.includes('/gsc/history')), true);
    } finally {
        fetchMock.restore();
    }
});
