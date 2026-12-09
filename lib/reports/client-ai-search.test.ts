import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { loadGscAiMonth } from '@/lib/supabase/gsc-ai';
import { renderClientReportHtml } from './client-html';
import { findClientCopyViolations } from './copy-rules';
import { clientReportFromSnapshot } from './render-model';

const scope = { organizationId: 'org', clientId: 'client', property: 'sc-domain:example.test' };
const range = { start: '2026-11-01', end: '2026-11-30' };
const sample = "Google's AI features (AI Overviews and AI Mode) sent 42 clicks from 3,100 views this month. These clicks are part of your 510 total web clicks.";

function model(aiSearch?: unknown) {
    const report = clientReportFromSnapshot({ reportMonth: '2026-11', aiSearch });
    assert.ok(report);
    return report;
}

test('the client summary and HTML contain one plain AI Search line with the web total', () => {
    const report = model({ clicks: 42, impressions: 3100, webClicks: 510 });
    assert.deepEqual(report.summary.filter(block => block.kind === 'ai_search'), [{ kind: 'ai_search', sentence: sample }]);
    assert.deepEqual(findClientCopyViolations(sample, ['gsc']), []);
    assert.doesNotMatch(sample, /\b(scope|generativeAi|GSC API|facts|grain|hours?)\b/i);
    const html = renderClientReportHtml(report, { audience: 'client', pages: 'summary' });
    assert.equal(html.match(/data-client-block="ai_search"/g)?.length, 1);
    assert.ok(html.includes(sample.replaceAll("'", '&#39;')));
});

test('zero impression months are omitted and low volume months still show', () => {
    const zero = model({ clicks: 0, impressions: 0, webClicks: 510 });
    assert.ok(!zero.summary.some(block => block.kind === 'ai_search'));
    const lowVolume = model({ clicks: 1, impressions: 5, webClicks: null });
    assert.deepEqual(lowVolume.summary.filter(block => block.kind === 'ai_search'), [{
        kind: 'ai_search',
        sentence: "Google's AI features (AI Overviews and AI Mode) sent 1 click from 5 views this month. AI clicks are already included in your web clicks.",
    }]);
});

for (const code of ['42P01', 'PGRST205']) {
    test(`missing AI table (${code}) omits the line from the client report`, async () => {
        const fake = createClient('https://db.example.test', 'fake-key', {
            global: {
                fetch: async input => {
                    const url = new URL(String(input));
                    assert.equal(url.pathname, '/rest/v1/gsc_ai_daily_facts');
                    assert.equal(url.searchParams.get('client_id'), 'eq.client');
                    assert.equal(url.searchParams.get('organization_id'), 'eq.org');
                    assert.equal(url.searchParams.get('property'), 'eq.sc-domain:example.test');
                    assert.equal(url.searchParams.get('grain'), 'eq.property');
                    assert.deepEqual(url.searchParams.getAll('data_date'), ['gte.2026-11-01', 'lte.2026-11-30']);
                    return Response.json({ code, message: 'Missing relation' }, { status: 404 });
                },
            },
        });
        const ai = await loadGscAiMonth(fake, scope, range);
        assert.equal(ai, null);
        assert.ok(!model(ai).summary.some(block => block.kind === 'ai_search'));
    });
}
