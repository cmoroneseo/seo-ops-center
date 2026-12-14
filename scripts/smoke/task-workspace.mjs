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
        return route.fallback();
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
        async function cancelByKeyboard() {
            await button('New task').focus();
            await page.keyboard.press('Enter');
            await button('Cancel').focus();
            await page.keyboard.press('Enter');
            await page.waitForFunction(() => document.activeElement?.textContent.trim() === 'New task');
        }
        await cancelByKeyboard();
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
        await cancelByKeyboard();
        await page.getByLabel('Client', { exact: true }).selectOption(clientA.id);
        await button('New task').click();
        await title.fill('Mobile review');
        await button('Create Task').click();
        await page.locator('summary').getByText('Mobile review').waitFor();
        await page.goto(origin + '/experience/clients');
        await page.getByLabel('Search clients').fill(clientB.name);
        const deliveries = page.locator('.reviewHeader').getByRole('link', {name: 'Deliverables'});
        await deliveries.click();
        await page.waitForURL(origin + '/experience/deliverables?client=' + clientB.id);
        await page.getByRole('link', { name: 'Clients', exact: true }).click();
        await page.waitForFunction(name => document.querySelector('input[type=search]')?.value === name, clientB.name);
        await button('Reset filters').click();
        await button('New client').click();
        await page.getByText('Monthly', { exact: true }).click();
        await button('Continue').click();
        await page.getByText('Client details', { exact: true }).waitFor();
        await page.getByLabel('Client name *').fill('Synthetic onboarding');
        await page.getByLabel('Hours of search work per month').fill('8');
        await button('Create client and save services').click();
        await page.getByText('Client setup complete').waitFor();
        await page.keyboard.press('Escape');
        await page.locator('li').getByText('Synthetic onboarding').waitFor();
        await page.locator('li').filter({ hasText: clientA.name }).getByRole('button', { name: 'Edit client' }).click();
        await page.getByRole('dialog', { name: 'Edit client' }).waitFor();
        await page.keyboard.press('Escape');
        await page.goto(origin + '/experience/deliverables?client=' + clientA.id);
        await button('New deliverable').click();
        await page.getByPlaceholder('e.g. 5 Signs Your AC Needs Repair').fill('Synthetic article');
        await button('Create Deliverable').click();
        await button('Edit deliverable').click();
        const other = await context.newPage();
        other.setDefaultTimeout(8000);
        await other.goto(page.url());
        await other.getByRole('button', { name: 'Edit deliverable' }).click();
        const shortcut = other.getByRole('button', { name: 'Create production task' });
        await shortcut.waitFor();
        // Hold the first insert until both tabs have passed the existing-link lookup.
        const inserts = [];
        const taskRoute = 'http://127.0.0.1:54321/rest/v1/tasks?**';
        const race = async route => {
            if (route.request().method() !== 'POST') return route.fallback();
            inserts.push(route);
            if (inserts.length === 2) await Promise.all(inserts.map(r => r.fallback()));
        };
        await context.route(taskRoute, race);
        await Promise.all([button('Create production task').click(), shortcut.click()]);
        const outcome = p => p.getByRole('button', { name: /Production task created|Task already linked/ });
        await Promise.all([outcome(page).waitFor(), outcome(other).waitFor()]);
        assert.deepEqual((await Promise.all([outcome(page).innerText(), outcome(other).innerText()])).sort(),
            ['Production task created', 'Task already linked']);
        assert.equal(inserts.length, 2);
        await context.unroute(taskRoute, race);
        await other.close();
        await page.keyboard.press('Escape');
        await page.getByRole('link', { name: /Synthetic article/ }).waitFor();
        await button('Edit deliverable').click();
        await button('Task already linked').waitFor();
        assert.ok(await button('Task already linked').isDisabled());
        await page.keyboard.press('Escape');
        await page.getByRole('link', { name: 'Client tasks' }).click();
        await page.waitForURL(origin + '/experience/tasks?client=' + clientA.id);
        await page.reload();
        await page.locator('summary').getByText('Synthetic article').waitFor();
        assert.equal(await page.locator('summary').getByText('Synthetic article').count(), 1);
        await page.goto(origin + '/experience/campaigns?client=' + clientA.id);
        await button('Add task').click();
        await title.waitFor();
        assert.equal(await page.locator('#create-task-client').isDisabled(), true);
        const submitted = page.waitForRequest(req => new URL(req.url()).pathname === '/rest/v1/tasks' && req.method() === 'POST');
        await button('Create Task').click();
        const [task] = (await submitted).postDataJSON();
        assert.ok(task.initiative_id);
        assert.equal(task.client_id, clientA.id);
        await page.getByText('Task linked to initiative').waitFor();
        await button('Manage roadmap').click();
        await button('Add initiative').click();
        await page.getByRole('dialog').getByText('Title', { exact: true }).first().waitFor();
        await page.keyboard.press('Escape');
        await page.goto(origin + '/dashboard');
        await button('Open redesigned workspace').click();
        const rail = page.locator('aside[aria-label=Primary]');
        await rail.waitFor({state:'attached'});
        await page.setViewportSize({ width: 1440, height: 960 });
        await rail.getByText('Clients', {exact:true}).click();
        await page.waitForURL(origin + '/workspace');
        await page.goto(origin + '/workspace/' + clientB.id);
        await button('Content').first().waitFor();
        await page.reload();
        await rail.getByText('Operations', {exact:true}).click();
        await button('Back to Classic').click();
        await button('Open redesigned workspace').waitFor();
        assert.deepEqual(errors, []);
        console.log('PASS create, edit, reload, mobile save, client forms, deliverable to task and roadmap form with mock data');
    } catch (error) {
        console.error(errors, (await page.locator('body').innerText()).slice(-850));
        throw error;
    }
}
