import assert from 'node:assert/strict';
import { clientA, clientB } from './mock-supabase.mjs';

export async function checkTaskWorkspace(context, { origin, enabled }) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.hostname !== '127.0.0.1') return route.abort();
        if (url.pathname.startsWith('/api/integrations/')) {
            errors.push('Unexpected provider request ' + url.pathname);
            return route.abort();
        }
        return route.continue();
    });
    const button = name => page.getByRole('button', { name, exact: true });
    try {
        await page.goto(origin + '/experience/tasks?client=' + clientA.id);
        await page.getByText(enabled ? 'Owner workspace' : 'Read-only pilot', { exact: true }).waitFor();
        if (!enabled) {
            assert.equal(await button('New task').count(), 0);
            assert.equal(await button('Edit task').count(), 0);
            console.log('PASS task workspace rollback retains read-only list');
            return;
        }
        await button('New task').click();
        const title = page.getByPlaceholder('Task title…');
        await title.waitFor();
        assert.equal(await page.locator('#create-task-client').inputValue(), clientA.id);
        await title.fill('Check landing page');
        await button('Create Task').click();
        await button('Open task').waitFor();
        await page.locator('summary').getByText('Check landing page').click();
        await button('Edit task').click();
        await title.waitFor();
        assert.equal(await title.inputValue(), 'Check landing page');
        await title.fill('Check service page');
        await title.press('Enter');
        await page.locator('summary').getByText('Check service page').waitFor();
        await page.reload();
        await page.locator('summary').getByText('Check service page').waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.getByLabel('Client', { exact: true }).selectOption(clientB.id);
        await page.getByText('No tasks match these filters.').waitFor();
        await button('New task').click();
        await title.waitFor();
        assert.equal(await page.locator('#create-task-client').inputValue(), clientB.id);
        await button('Cancel').click();
        assert.deepEqual(errors, []);
        console.log('PASS create, edit, reload, mobile switching and cancel with mock data');
    } catch (error) {
        console.error(errors, (await page.locator('body').innerText()).slice(-850));
        throw error;
    }
}
