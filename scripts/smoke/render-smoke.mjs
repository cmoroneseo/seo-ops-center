// Manual render smoke test: run `npm run smoke:build` first, then `npm run smoke:render` (set CHROME_PATH if Chrome is not at /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { accessSync, closeSync, constants, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { checkPilot } from './owner-pilot.mjs';
import { clientA, clientB, multiPieceClient, outsideTimelineClient, startMock, unmatchedClientId, user, organization } from './mock-supabase.mjs';

const taskWorkspace = process.argv.includes('--task-workspace');
const host = '127.0.0.1';
const port = 3100;
const mockPort = 54321;
const origin = `http://${host}:${port}`;
const supabaseUrl = `http://${host}:${mockPort}`;
const outDir = resolve(process.env.SMOKE_OUT || '.smoke-out');
const logPath = join(outDir, 'server.log');
const nextCli = fileURLToPath(new URL('../../node_modules/next/dist/bin/next', import.meta.url));
const renderError = /Application error|client-side exception|Minified React error/i;
const realtimeError = /^WebSocket connection to 'ws:\/\/127\.0\.0\.1:54321\/realtime\/v1\/websocket(?:\?[^']*)?' failed:/;

function chromeExecutable() {
    if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
    const pathDirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
    for (const path of ['/usr/bin/google-chrome', ...['google-chrome', 'google-chrome-stable', 'chromium']
        .flatMap(name => pathDirs.map(dir => join(dir, name)))]) {
        try {
            accessSync(path, constants.X_OK);
            return path;
        } catch {
            // Try the next installed Chrome or Chromium binary.
        }
    }
    throw new Error('Chrome or Chromium was not found. Set CHROME_PATH to its executable.');
}

async function waitForNext(child, getSpawnError) {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
        if (getSpawnError()) throw getSpawnError();
        if (child.exitCode !== null || child.signalCode !== null) {
            throw new Error(`next start exited (${child.exitCode ?? child.signalCode}). See ${logPath}`);
        }
        try {
            const response = await fetch(`${origin}/login`, { redirect: 'manual', signal: AbortSignal.timeout(1_000) });
            await response.body?.cancel();
            if (response.ok) return;
        } catch {
            // Retry while the child is starting.
        }
        await delay(200);
    }
    throw new Error(`Timed out waiting for ${origin}. See ${logPath}`);
}

async function withNext(enabled, run, chartsEnabled = true) {
    // Check the port before starting so a readiness probe cannot hit an existing app.
    const probe = createServer().listen(port, host);
    await once(probe, 'listening');
    probe.close();
    await once(probe, 'close');

    const log = openSync(logPath, 'a');
    let child;
    try {
        writeFileSync(log, `\n--- Guided setup ${enabled ? 'on' : 'off'} ---\n`);
        child = spawn(process.execPath, [nextCli, 'start', '-p', String(port), '-H', host], {
            env: {
                ...process.env,
                NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
                NEXT_PUBLIC_SUPABASE_ANON_KEY: 'smoke_anon_key',
                SUPABASE_SERVICE_ROLE_KEY: 'smoke_service_key',
                NEXT_PUBLIC_SITE_URL: origin,
                SEO_OPS_OWNER_PILOT: String(enabled || taskWorkspace),
                SEO_OPS_OWNER_ORG_ID: organization.id,
                SEO_OPS_OWNER_USER_ID: user.id,
                SEO_OPS_CLIENT_DIRECTORY: String(taskWorkspace),
                SEO_OPS_TASK_PILOT: String(taskWorkspace),
                SEO_OPS_OPERATIONS_WORKSPACE: String(taskWorkspace && enabled),
                SEO_OPS_DELIVERABLE_PILOT: String(taskWorkspace),
                SEO_OPS_CAMPAIGN_PILOT: String(taskWorkspace),
                NEXT_PUBLIC_CAMPAIGN_WORKSPACE: String(taskWorkspace),
                SEO_OPS_OWNER_DESIGN: String(taskWorkspace && enabled),
                SEO_OPS_TASK_WORKSPACE: String(taskWorkspace && enabled),
                AGENCY_DASHBOARD: String(chartsEnabled),
                AGENCY_DASHBOARD_ORG_IDS: organization.id,
                GUIDED_SETUP_ENABLED: String(enabled),
                GUIDED_SETUP_CLIENT_IDS: enabled ? clientA.id : '',
                DELIVERABLES_TIMELINE_ENABLED: String(enabled),
                DELIVERABLES_TIMELINE_CLIENT_IDS: [clientA.id, clientB.id, multiPieceClient.id, unmatchedClientId].join(','),
            },
            stdio: ['ignore', log, log],
        });
    } finally {
        closeSync(log);
    }

    let spawnError;
    const closed = new Promise(resolveClose => {
        child.once('close', resolveClose);
        child.on('error', error => { spawnError = error; });
    });
    try {
        await waitForNext(child, () => spawnError);
        await run();
    } finally {
        child.kill('SIGTERM');
        const forceStop = setTimeout(() => child.kill('SIGKILL'), 5_000);
        try {
            await closed;
        } finally {
            clearTimeout(forceStop);
        }
    }
}

function reportFailure(label, error) {
    const detail = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim();
    console.error(`FAIL ${label} - ${detail}`);
    process.exitCode = 1;
}

async function checkPage(context, enabled, { name, path, heading, noBanner, timeline, status = 200 }) {
    const label = `flag ${enabled ? 'on' : 'off'} ${path}`;
    const url = origin + path;
    let page;
    let failure;
    const errors = [];
    try {
        if (status === 404) {
            const response = await context.request.get(url, { maxRedirects: 0, timeout: 30_000 });
            assert.equal(response.status(), status, `Expected HTTP ${status}, got ${response.status()}`);
        } else {
            page = await context.newPage();
            page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
            page.on('console', message => {
                if (message.type() !== 'error') return;
                const text = message.text();
                if (message.args().length === 0) {
                    if (realtimeError.test(text)) return;
                    // Chrome reports the banner's intentional 404 as a resource diagnostic.
                    const clientId = new URL(url).pathname.split('/').at(-1);
                    if ((!enabled || noBanner) && message.location().url === `${origin}/api/clients/${clientId}/guided-setup`
                        && /^Failed to load resource: the server responded with a status of 404(?:\s|$)/.test(text)) return;
                }
                errors.push(`console error: ${text}`);
            });
            const response = await page.goto(url, { timeout: 30_000 });
            assert.equal(response?.status(), status, `Expected HTTP ${status}, got ${response?.status()}`);
            assert.equal(page.url(), url, `Unexpected navigation to ${page.url()}`);
            await page.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout: 15_000 });
            // Give hydration and its initial requests (including the banner fetch) time to settle.
            await page.waitForLoadState('networkidle', { timeout: 15_000 });
            const body = await page.locator('body').innerText({ timeout: 5_000 });
            assert.doesNotMatch(body, renderError, 'The page rendered an application error');
            if (noBanner) assert.doesNotMatch(body, /Finish setup/i, 'The guided setup banner should be absent');
            if (timeline) await checkTimeline(page, name, timeline);
        }
    } catch (error) {
        failure = error;
    } finally {
        if (page) {
            await page.screenshot({ path: join(outDir, `${name}.png`), timeout: 5_000 }).catch(error => { failure ??= error; });
            await page.close();
        }
    }
    if (errors.length > 0) reportFailure(label, errors.join(' | '));
    else if (failure) reportFailure(label, failure);
    else console.log(`PASS ${label}`);
}

async function checkTimeline(page, name, scenario) {
    const timeline = page.getByRole('region', { name: 'Deliverables timeline' });
    const link = page.locator(`a[href$="?tab=deliverables"]`);
    if (scenario === 'unmatched') {
        assert.equal(await timeline.count(), 0, 'Unknown clients must not show a timeline');
        return;
    }
    if (scenario === 'classic' || scenario === 'classic-with-history') {
        await page.getByRole('heading', { name: 'Deliverables', exact: true }).waitFor();
        await page.getByRole('button', { name: 'Previous month', exact: true }).waitFor();
        assert.ok(await link.count(), 'Classic Deliverables navigation must remain present');
        assert.equal(await timeline.count(), 0, 'Classic must not be replaced by the timeline');
        const history = page.getByRole('link', { name: 'View recorded delivery history', exact: true });
        if (scenario === 'classic-with-history') {
            await history.waitFor();
            assert.match(await history.getAttribute('href'), /[?&]deliverablesView=history/);
        } else {
            assert.equal(await history.count(), 0, 'Unavailable history must not be offered');
        }
        return;
    }
    await timeline.waitFor();
    await page.getByRole('link', { name: 'Back to Classic Deliverables', exact: true }).waitFor();
    assert.ok(await link.count(), 'Client Deliverables navigation must be present');
    const strip = timeline.getByRole('group', { name: 'Contract month strip' });
    await strip.waitFor();
    assert.equal(await timeline.getByRole('button', { name: /Create .*publish|change stage/i }).count(), 0);
    if (scenario === 'hrig') {
        await timeline.getByText('7 marked delivered', { exact: true }).waitFor();
        await timeline.getByText('4 marked published · 3 delivered, not marked published', { exact: true }).waitFor();
        await timeline.getByText('1 piece per contract month', { exact: true }).waitFor();
        assert.doesNotMatch(await timeline.innerText(), /7 of 7|live yet/);
        assert.equal(await strip.getByRole('button').count(), 7);
        await timeline.getByText('Owed unknown before', { exact: false }).first().waitFor();
        await timeline.getByRole('button', { name: 'About this timeline' }).click();
        await page.getByText('Only verified in-app dates count toward pace. Imported dates do not count toward pace.').waitFor();
        await page.screenshot({ path: join(outDir, name + '-info.png') });
        await page.keyboard.press('Escape');
        const earlier = timeline.getByRole('button', { name: /Earlier · M1/ });
        await earlier.waitFor();
        await earlier.click();
        await timeline.getByRole('button', { name: /Month 1,.*Fractional HR Vs HRIG/ }).waitFor();
        await timeline.getByRole('button', { name: 'Show last 6' }).click();
    } else {
        await timeline.getByText('5 marked delivered', { exact: true }).waitFor();
        await timeline.getByText('4 marked published · 1 delivered, not marked published', { exact: true }).waitFor();
        await timeline.getByText('3 pieces per contract month', { exact: true }).waitFor();
        assert.equal(await strip.getByRole('button').count(), 3);
    }
    const month = timeline.getByRole('button', { name: scenario === 'hrig' ? /Month 2,.*PEO vs HR Consulting/ : /Month 2,.*Duct cleaning/ });
    await month.click();
    const drawer = page.getByRole('dialog', { name: 'Month 2' });
    await drawer.waitFor();
    if (scenario === 'hrig') {
        await drawer.getByText(/No recorded term/).waitFor();
        await drawer.getByText('Imported from the old sheet, Dec 10', { exact: true }).waitFor();
        await drawer.getByText('Date from the old sheet (unverified): 10/19/2026', { exact: true }).waitFor();
    } else {
        assert.equal(await drawer.getByRole('listitem').count(), 3);
        await drawer.getByText(/3 owed/).waitFor();
    }
    await page.screenshot({ path: join(outDir, name + '-drawer.png') });
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'hidden' });
    assert.equal(await month.evaluate(element => element === document.activeElement), true, 'Closing restores focus to the month card');
    if (scenario === 'hrig') {
        await page.setViewportSize({ width: 390, height: 844 });
        await strip.waitFor();
        const segments = await strip.getByRole('button').evaluateAll(buttons => buttons.map(button => {
            const { width, height } = button.getBoundingClientRect();
            return { width, height };
        }));
        assert.ok(segments.every(({ width, height }) => width >= 52 && height >= 44), 'Mobile month strip touch targets are too small');
        await page.screenshot({ path: join(outDir, name + '-mobile.png') });
        await page.setViewportSize({ width: 1440, height: 980 });
    }
}

async function addSmokeSession(context) {
    const session = {
        access_token: 'smoke-access', refresh_token: 'smoke-refresh', token_type: 'bearer',
        expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user,
    };
    const ref = new URL(supabaseUrl).hostname.split('.')[0];
    await context.route(/^https?:\/\//, route => {
        const target = new URL(route.request().url()).origin;
        return target === origin || target === supabaseUrl ? route.continue() : route.abort();
    });
    await context.addCookies([{
        name: `sb-${ref}-auth-token`,
        value: 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url'),
        url: origin,
    }]);
}

async function run() {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(logPath, '');
    const mock = startMock({ port: mockPort, appOrigin: origin, taskWorkspace });
    let browser;
    try {
        await once(mock, 'listening');
        browser = await chromium.launch({ executablePath: chromeExecutable(), headless: true });
        if (taskWorkspace) {
            const { checkTaskWorkspace } = await import('./task-workspace.mjs');
            for (const enabled of [true, false]) {
                await withNext(enabled, async () => {
                    const context = await browser.newContext();
                    try {
                        await addSmokeSession(context);
                        await checkTaskWorkspace(context, { origin, enabled });
                        if (enabled) {
                            const { checkOwnerDesign } = await import('./owner-design.mjs');
                            await checkOwnerDesign(context, { origin, outDir });
                        }
                    } finally {
                        await context.close();
                    }
                });
            }
            return;
        }
        const workspaceA = `/workspace/${clientA.id}`;
        const workspaceB = `/workspace/${clientB.id}`;
        for (const [enabled, cases] of [
            [true, [
                { name: 'workspace-a', path: workspaceA, heading: clientA.name },
                { name: 'setup-a', path: `${workspaceA}/setup`, heading: 'Guided setup' },
                { name: 'workspace-b', path: workspaceB, heading: clientB.name, noBanner: true },
                { path: `${workspaceB}/setup`, status: 404 },
                { name: 'deliverables-hrig', path: `${workspaceA}?tab=deliverables&deliverablesView=history`, heading: clientA.name, timeline: 'hrig' },
                { name: 'deliverables-multi-piece', path: `/workspace/${multiPieceClient.id}?tab=deliverables&deliverablesView=history`, heading: multiPieceClient.name, timeline: 'multi', noBanner: true },
                { name: 'deliverables-hrig-classic', path: `${workspaceA}?tab=deliverables`, heading: clientA.name, timeline: 'classic-with-history' },
                { name: 'deliverables-no-content', path: `${workspaceB}?tab=deliverables`, heading: clientB.name, timeline: 'classic', noBanner: true },
                { name: 'deliverables-no-content-history', path: `${workspaceB}?tab=deliverables&deliverablesView=history`, heading: clientB.name, timeline: 'classic', noBanner: true },
                { name: 'deliverables-outside-pilot', path: `/workspace/${outsideTimelineClient.id}?tab=deliverables`, heading: outsideTimelineClient.name, timeline: 'classic', noBanner: true },
                { name: 'deliverables-unmatched', path: `/workspace/${unmatchedClientId}?tab=deliverables`, heading: 'Client not found', timeline: 'unmatched', noBanner: true },
            ]],
            [false, [
                { name: 'workspace-a-flag-off', path: workspaceA, heading: clientA.name },
                { name: 'deliverables-flag-off', path: `${workspaceA}?tab=deliverables`, heading: clientA.name, timeline: 'classic' },
            ]],
        ]) {
            await withNext(enabled, async () => {
                const context = await browser.newContext({ viewport: { width: 1440, height: 980 } });
                try {
                    await addSmokeSession(context);
                    await checkPilot(context, { enabled, origin, outDir });
                    if (!process.argv.includes('--pilot-only')) {
                        for (const testCase of cases) await checkPage(context, enabled, testCase);
                    }
                } finally {
                    await context.close();
                }
            });
        }
        await withNext(true, async () => {
            const context = await browser.newContext();
            try {
                await addSmokeSession(context);
                const page = await context.newPage();
                const chartRequests = [];
                page.on('request', req => {
                    if (new URL(req.url()).pathname === '/api/agency-dashboard') chartRequests.push(req.url());
                });
                await page.goto(origin + '/experience');
                await page.getByText('Performance charts require agency dashboard access.').waitFor();
                assert.deepEqual(chartRequests, []);
                console.log('PASS owner pilot with chart eligibility denied');
            } finally {
                await context.close();
            }
        }, false);
    } finally {
        try {
            await browser?.close();
        } finally {
            if (mock.listening) {
                const closed = once(mock, 'close');
                mock.close();
                mock.closeAllConnections();
                await closed;
            }
        }
    }
}

await run().catch(error => reportFailure('render smoke', error));
