// Node 22. Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
// BASECAMP_ACCOUNT_ID and BASECAMP_ACCESS_TOKEN. The app's optional Basecamp
// refresh credentials work here too.
// Dry run: node --import tsx scripts/basecamp/backfill-due-dates-and-descriptions.ts > changes.csv
// Write:   node --import tsx scripts/basecamp/backfill-due-dates-and-descriptions.ts --apply --i-understand-this-writes-prod > changes.csv
// CSV includes to-dos for all linked clients, including inactive ones. Progress/errors go to stderr.
import { parseArgs } from 'node:util';
import { setTimeout as pause } from 'node:timers/promises';
import { isBasecampConfigured, readBasecampTodo } from '../../lib/basecamp/api';
import { createTodoSyncSource, createTodoSyncWriter } from '../../lib/basecamp/todo-sync-store';
import { applyBasecampTodoToTask, hasBasecampTodoFields, taskDueDateUtcDay } from '../../lib/basecamp/todo-sync';
import { createAdminClient } from '../../lib/supabase/admin';

const PAGE_SIZE = 50;

function csvCell(value: string | null): string {
    return `"${(value ?? '').replace(/"/g, '""')}"`;
}

async function main() {
    const { values } = parseArgs({
        options: {
            apply: { type: 'boolean' },
            'i-understand-this-writes-prod': { type: 'boolean' },
        },
    });
    if (values.apply && !values['i-understand-this-writes-prod']) {
        console.error('--apply requires --i-understand-this-writes-prod');
        process.exitCode = 1;
        return;
    }
    if (!isBasecampConfigured()) throw new Error('Basecamp configuration unavailable');

    const admin = createAdminClient();
    const source = createTodoSyncSource(admin, false);
    const save = createTodoSyncWriter(admin);
    const total = await source.count();
    let failed = 0;
    let checked = 0;
    console.log('task_id,client,app_due,basecamp_due,planned_change,description_cleanup');
    for (let offset = 0; offset < total; offset += PAGE_SIZE) {
        const tasks = await source.list(offset, PAGE_SIZE);
        for (const task of tasks) {
            if (checked > 0) await pause(100);
            checked += 1;
            try {
                const read = await readBasecampTodo(task.basecampProjectId, task.basecampTodoId, AbortSignal.timeout(5_000));
                if (!read.ok && read.status === 404) continue;
                if (!read.ok && read.status === 429) {
                    console.error('Basecamp rate limit reached. CSV is partial.');
                    process.exitCode = 1;
                    return;
                }
                if (!read.ok || String(read.todo?.id) !== task.basecampTodoId || !hasBasecampTodoFields(read.todo)) {
                    failed += 1;
                    continue;
                }
                const { patch, changes } = applyBasecampTodoToTask(task, read.todo);
                console.log([
                    task.id, task.clientName, taskDueDateUtcDay(task.due_date), read.todo.due_on,
                    changes.join('+') || 'none', changes.includes('description') ? 'yes' : 'no',
                ].map(csvCell).join(','));
                if (values.apply && changes.length
                    && !await save(task, patch, changes, new Date().toISOString(), 'Basecamp')) failed += 1;
            } catch {
                failed += 1;
            }
        }
    }
    if (failed) {
        console.error(`Basecamp backfill had ${failed} failed or conflicting tasks.`);
        process.exitCode = 1;
    }
}

void main().catch(() => {
    console.error('Basecamp backfill failed. Check arguments and integration configuration.');
    process.exitCode = 1;
});
