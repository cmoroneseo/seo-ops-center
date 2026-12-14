import assert from 'node:assert/strict';
import { join } from 'node:path';
import { clientA, clientB, organization } from './mock-supabase.mjs';

function dashboard(url, settled) {
    const days = url.searchParams.get('range') === '7d' ? 7 : 28;
    const previous = url.searchParams.get('period') === 'previous';
    const buckets = Array.from({ length: days }, (_, index) =>
        new Date(Date.UTC(2026, 2, index + 1 - (previous ? days : 0))).toISOString().slice(0, 10),
    );
    return {
        buckets,
        currentLabel: 'Current',
        previousLabel: 'Previous',
        cards: [clientA, clientB].map(({ id }, i) => ({
            clientId: id,
            currentTotals: { days },
            // Real cards always carry the previous window from the same response.
            previousTotals: { days },
            preliminary: !settled && !previous && i === 0,
            metrics: { clicks: { value: days * (i + 1), change: 0 } },
            series: { clicks: buckets.map(() => i + 1) },
            ga4: {
                mapped: i === 0, unavailable: false,
                metrics: {
                    sessions: { value: days }, engagementRate: { value: 0 },
                    organicSessions: { value: previous ? days : days - 1, previous: days, change: previous ? 0 : -1 / days },
                    keyEvents: { value: 0, previous: 0, change: 0 },
                },
                series: {
                    organicSessions: buckets.map((_, day) => previous || day > 0 ? 1 : null),
                    keyEvents: buckets.map(() => 0),
                },
            },
        })),
    };
}

export async function checkPilot(context, { enabled, origin, outDir }) {
    const url = origin + '/experience';
    if (!enabled) {
        const response = await context.request.get(url, { maxRedirects: 0 });
        assert.equal(response.status(), 404, 'Disabled owner pilot must be unavailable');
        return;
    }
    const page = await context.newPage();
    const errors = [];
    const requests = [];
    let settled = false;
    let fail = false;
    let release;
    const loading = new Promise(resolve => { release = resolve; });
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => errors.push(e.message));
    // Record even a one-frame false denial before the charts settle.
    await page.addInitScript(() => {
        window.falseDenial = false;
        new MutationObserver(() => {
            if (document.body?.innerText.includes('Performance charts require agency dashboard access'))
                window.falseDenial = true;
        }).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await page.route('**/api/**', async (route) => {
        const req = route.request();
        const path = new URL(req.url());
        requests.push(path.pathname);
        if (path.origin !== origin || req.method() !== 'GET') {
            errors.push(req.method() + ' ' + path.pathname);
            return route.abort();
        }
        if (path.pathname === '/api/agency-dashboard') {
            if (
                path.searchParams.get('ownerPilot') !== '1' ||
                path.searchParams.get('team') !== organization.id
            )
                errors.push('Missing pilot or organization scope');
            await loading;
            if (fail) return route.fulfill({ status: 503, body: '' });
            return route.fulfill({ json: dashboard(path, settled) });
        }
        if (path.pathname === '/api/integrations/status')
            return route.fulfill({ json: { integrations: [] } });
        if (path.pathname === '/api/integrations/semrush' && !path.searchParams.has('list'))
            return route.fulfill({ json: { accountConfigured: true, projectId: '42' } });
        if (path.pathname === '/api/clients/' + clientB.id + '/basecamp-config')
            return route.fulfill({ json: { accountConfigured: true, basecamp_sync_enabled: false } });
        errors.push('Unexpected request ' + path.pathname);
        await route.abort();
    });
    let hydrate;
    const hydration = new Promise(resolve => { hydrate = resolve; });
    await page.route('**/_next/static/**/*.js', async route => {
        await hydration;
        return route.continue();
    });
    try {
        const button = (name) => page.getByRole('button', { name, exact: true });
        const chart = async (clicks) => {
            await page
                .getByRole('button', { name: new RegExp('Organic clicks ' + clicks + '\\b') })
                .waitFor();
            assert.equal(await page.evaluate(() => window.falseDenial), false, 'Transient access denial');
        };
        await page.goto(url + '?client=' + clientA.id, { waitUntil: 'commit' });
        await page.getByText('Checking access…').waitFor();
        assert.equal(requests.includes('/api/agency-dashboard'), false);
        hydrate();
        await page.getByText('Loading performance…').waitFor();
        release();
        await chart(28);
        for (const days of [28, 7]) {
            await page.getByLabel('Date range').selectOption(String(days));
            await chart(days);
            await page.getByRole('button', { name: /Organic clicks.*Preliminary data/ }).waitFor();
            await button('Analytics').click();
            await page.getByText(`Partial comparison · current ${days - 1}/${days}, previous ${days}/${days} days`).waitFor();
            await page.getByRole('button', { name: /Key events · all channels 0 Unchanged/ }).waitFor();
            await button('Search Console').click();
        }
        settled = true;
        fail = true;
        await page.getByLabel('Date range').selectOption('28');
        await page.getByRole('alert').filter({ hasText: 'Could not load performance' }).waitFor();
        fail = false;
        await button('Retry').click();
        await page.getByRole('button', { name: /Organic clicks 28 Unchanged/ }).waitFor();
        async function checkClient(client, counts) {
            const heading = page.getByRole('heading', { level: 1, name: client.name, exact: true });
            await heading.waitFor();
            assert.equal(await heading.locator('select').count(), 0);
            assert.equal(await page.getByRole('combobox', { name: 'Switch client' }).inputValue(), client.id);
            assert.deepEqual(await page.locator('.reviewEvidence .sourceSummary strong').allTextContents(), counts);
            assert.equal(await page.getByRole('link', { name: 'View client tasks in Classic' }).getAttribute('href'),
                '/tasks?client=' + client.id);
            assert.equal(await page.getByRole('link', { name: 'View client deliverables in Classic' }).getAttribute('href'),
                '/workspace/' + client.id + '?tab=deliverables');
        }
        async function analyticsWeek(client, counts) {
            await checkClient(client, counts);
            assert.equal(await button('Analytics').getAttribute('aria-pressed'), 'true');
            assert.equal(await page.getByLabel('Date range').inputValue(), '7');
            if (client.id === clientA.id) {
                await page.getByText('Partial comparison · current 6/7, previous 7/7 days').waitFor();
            } else {
                await page.getByText(/Choose a GA4 property/).waitFor();
            }
        }
        await page.goto(url + '?client=' + clientA.id + '&range=bogus&panel=unknown');
        await chart(28);
        await checkClient(clientA, ['2', '1', '2']);
        await page.getByLabel('Date range').selectOption('7');
        await chart(7);
        await button('Analytics').click();
        await analyticsWeek(clientA, ['2', '1', '2']);
        await page.getByLabel('Switch client').focus();
        // Headless macOS Chrome does not commit a native select with ArrowDown alone.
        if (process.platform === 'darwin') await page.keyboard.type(clientB.name);
        else await page.keyboard.press('ArrowDown');
        await analyticsWeek(clientB, ['1', '0', '1']);
        await page.reload();
        await analyticsWeek(clientB, ['1', '0', '1']);
        await page.goBack();
        await analyticsWeek(clientA, ['2', '1', '2']);
        await page.goBack();
        await chart(7);
        await page.goForward();
        await page.goForward();
        await analyticsWeek(clientB, ['1', '0', '1']);
        await button('Search Console').click();
        await chart(14);
        assert.equal(
            await page.getByRole('link', { name: 'Open client in Classic' }).getAttribute('href'),
            '/workspace/' + clientB.id,
        );
        await button('Integrations').click();
        await button('Refresh status').waitFor();
        await page.getByText('Project linked', { exact: true }).waitFor();
        await page.getByText('Sync off', { exact: true }).waitFor();
        assert.equal(await page.getByRole('link').count(), 4, 'Only the four Classic links should appear');
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 900 });
            await checkClient(clientB, ['1', '0', '1']);
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
            await page.screenshot({ path: join(outDir, 'pilot-' + width + '.png'), fullPage: true });
        }
        assert.ok(requests.includes('/api/integrations/status'));
        assert.deepEqual(errors, []);
        console.log('PASS owner pilot access, chart loading, client switching and read-only integrations');
    } finally {
        hydrate();
        release();
        await page.close();
    }
}
