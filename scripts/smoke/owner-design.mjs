import assert from 'node:assert/strict';
import { join } from 'node:path';
import { clientA } from './mock-supabase.mjs';

// Owner redesign walk-through against the disposable server: opt in, visit the
// main staff and client routes in light and dark at desktop and 390px, check the
// neutral canvases and mobile overflow, confirm Monthly Work makes no Search
// Console request, then leave with Back to Classic.
export async function checkOwnerDesign(context, { origin, outDir }) {
    const page = await context.newPage();
    const errors = [];
    const gsc = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
        const path = new URL(r.url()).pathname;
        if (path.startsWith('/api/integrations/google/gsc/')) gsc.push(path);
    });
    page.setDefaultTimeout(15000);
    const client = '/workspace/' + clientA.id;
    const routes = [
        ['overview', '/dashboard'],
        ['clients', '/workspace'],
        ['client', client],
        ['content', client + '?tab=overview&studio=planner'],
        ['delivery', client + '?tab=deliverables'],
        ['monthly-work', client + '?tab=campaign-workspace&campaignView=work'],
        ['tasks', '/tasks'],
        ['deliverables', '/deliverables'],
        ['reports', '/reports'],
    ];
    await page.goto(origin + '/dashboard');
    await page.getByRole('button', { name: 'Open redesigned workspace' }).click();
    await page.locator('.approved.navigation').waitFor();
    const canvas = { light: 'rgb(246, 248, 252)', dark: 'rgb(11, 11, 12)' };
    for (const theme of ['light', 'dark']) {
        await page.evaluate(value => localStorage.setItem('theme', value), theme);
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 980 });
            for (const [name, path] of routes) {
                const before = gsc.length;
                await page.goto(origin + path);
                await page.locator('main').waitFor();
                await page.waitForLoadState('networkidle').catch(() => {});
                const shell = await page.evaluate(() => {
                    const root = document.querySelector('.ops-preview');
                    return {
                        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
                        background: root && getComputedStyle(root).backgroundColor,
                        overflow: document.documentElement.scrollWidth - innerWidth,
                    };
                });
                assert.equal(shell.theme, theme, name);
                assert.equal(shell.background, canvas[theme], `${name} ${theme} canvas`);
                if (width === 390) assert.ok(shell.overflow <= 1, `${name} overflows ${shell.overflow}px at 390`);
                if (name === 'monthly-work') assert.equal(gsc.length, before, 'Monthly Work requested Search Console');
                if (name === 'delivery') {
                    const content = page.getByRole('navigation', { name: 'Client shortcuts' }).getByRole('link', { name: 'Content', exact: true });
                    assert.match(await content.getAttribute('href'), new RegExp(clientA.id + '\\?tab=overview&studio=planner'));
                }
                await page.screenshot({ path: join(outDir, `design-${theme}-${width}-${name}.png`) });
            }
        }
    }
    await page.setViewportSize({ width: 1440, height: 980 });
    await page.goto(origin + '/dashboard');
    await page.getByRole('button', { name: 'Operations' }).click();
    await page.getByRole('button', { name: 'Back to Classic' }).click();
    await page.getByRole('button', { name: 'Open redesigned workspace' }).waitFor();
    assert.equal(await page.locator('.approved.navigation').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS owner redesign routes in light and dark at 1440 and 390, Monthly Work without Search Console, Back to Classic');
}
