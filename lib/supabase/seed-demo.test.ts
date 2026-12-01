import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoSeeder } from './seed-demo';

test('retrying after a partial demo seed reuses every record ID and preserves tenant scope', async () => {
    const records = new Map<string, Set<string>>();
    let shouldFail = true;
    const seed = createDemoSeeder({
        from(table) {
            return {
                async upsert(rows, options) {
                    assert.deepEqual(options, { onConflict: 'id', ignoreDuplicates: true });
                    if (table === 'tasks' && shouldFail) {
                        shouldFail = false;
                        return { error: { message: 'Task insert failed' } };
                    }
                    const ids = records.get(table) ?? new Set<string>();
                    for (const row of rows) {
                        assert.equal(row.organization_id, 'org-1');
                        ids.add(row.id);
                    }
                    records.set(table, ids);
                    return { error: null };
                },
            };
        },
    }, 'org-1');

    assert.deepEqual(await seed(), { success: false, error: 'tasks: Task insert failed' });
    assert.deepEqual(await seed(), { success: true });
    assert.deepEqual(Array.from(records, ([table, rows]) => [table, rows.size]), [
        ['clients', 3], ['projects', 3], ['campaign_initiatives', 3], ['tasks', 9], ['monthly_plans', 3],
    ]);
});

test('each demo client gets one project and its own three tasks', async () => {
    const tables = new Map<string, Array<Record<string, unknown>>>();
    const seed = createDemoSeeder({
        from(table) {
            return {
                async upsert(rows, options) {
                    assert.deepEqual(options, { onConflict: 'id', ignoreDuplicates: true });
                    tables.set(table, rows);
                    return { error: null };
                },
            };
        },
    }, 'org-1');

    assert.deepEqual(await seed(), { success: true });

    const clients = tables.get('clients') ?? [];
    const initiatives = tables.get('campaign_initiatives') ?? [];
    const tasks = tables.get('tasks') ?? [];
    assert.deepEqual(clients.map(row => row.name), ['EcoStream Energy', 'Luxe Real Estate', 'PetPalace']);
    assert.equal(tasks.filter(row => !row.client_id).length, 0);
    assert.equal(new Set(tasks.map(row => row.id)).size, 9);

    for (const client of clients) {
        assert.equal(client.organization_id, 'org-1');
        const projects = initiatives.filter(row => row.client_id === client.id);
        assert.equal(projects.length, 1);
        assert.equal(projects[0]?.organization_id, 'org-1');
        assert.equal(projects[0]?.title, `${client.name} SEO`);
        const clientTasks = tasks.filter(row => row.client_id === client.id);
        assert.equal(clientTasks.length, 3);
        assert.deepEqual(clientTasks.map(row => row.initiative_id), [projects[0]?.id, projects[0]?.id, projects[0]?.id]);
        assert.deepEqual(clientTasks.map(row => row.title), [
            'Keyword Research & Mapping',
            'On-Page Optimization',
            'Monthly Performance Report',
        ]);
        assert.equal(new Set(clientTasks.map(row => row.project_id)).size, 1);
    }
});
