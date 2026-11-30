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

    assert.deepEqual(await seed(), { success: false, error: 'Task insert failed' });
    assert.deepEqual(await seed(), { success: true });
    assert.deepEqual(Array.from(records, ([table, rows]) => [table, rows.size]), [
        ['clients', 3], ['projects', 3], ['tasks', 9], ['monthly_plans', 3],
    ]);
});
