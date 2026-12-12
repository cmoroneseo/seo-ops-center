'use client';

import { useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Tasks, Button } from './Tasks';
import type { Task, ClientProject } from '@/lib/types';
import { updateTask } from '@/lib/supabase/tasks';
import { localDateKey } from '@/lib/tasks/my-tasks';
import { taskClientIndex } from '@/lib/dashboard/work';
import { Mark } from './Mark';

const filters: Record<string, string> = {
    mine: 'Mine',
    all: 'All',
    todo: 'To do',
    done: 'Completed',
    in_progress: 'In progress',
    overdue: 'Overdue',
    unassigned: 'Unassigned',
    today: 'Due today',
    no_due_date: 'No due date',
};
export function TaskHub({
    tasks,
    clients,
    members,
    initial,
    organizationId,
    userId,
    open,
    updated,
    create,
    classic,
    relatedId,
    clientFilter,
}: {
    tasks: Task[];
    clients: ClientProject[];
    members: Record<string, string>;
    initial: string | null;
    organizationId: string;
    userId: string;
    open: (t: Task, finish?: boolean) => void;
    updated: (t: Task) => void;
    create: (clientId: string | null) => void;
    classic: () => void;
    relatedId: string | null;
    clientFilter: string | null;
}) {
    const router = useRouter();
    const linkedOnly = useSearchParams().get('basecamp') === 'linked';
    function toggleBasecamp() {
        const url = new URL(window.location.href);
        if (linkedOnly) url.searchParams.delete('basecamp');
        else url.searchParams.set('basecamp', 'linked');
        window.history.replaceState(null, '', url);
    }
    const [filter, setFilter] = useState(filters[initial ?? ''] ?? 'Open');
    const [error, report] = useState('');
    const busy = useRef(false);
    const [saving, setSaving] = useState(false);
    const ids = Array.from(
        new Set([...clients.map((c) => c.id), ...tasks.map((t) => t.clientId ?? '')]),
    ).sort();
    const byId = new Map(clients.map((c) => [c.id, c]));
    const names = ids.map(
        (id) => byId.get(id)?.clientName ?? tasks.find((t) => t.clientId === id)?.clientName ?? 'No client',
    );
    const [unlinked, setUnlinked] = useState(false);
    const client = unlinked && !clientFilter ? ids.indexOf('') : taskClientIndex(ids, names, clientFilter);
    const select = (i: number) => {
        const url = new URL(window.location.href);
        setUnlinked(ids[i] === '');
        if (ids[i]) url.searchParams.set('client', ids[i]);
        else url.searchParams.delete('client');
        window.history.replaceState(null, '', url);
    };
    const people = [
        '',
        ...Array.from(new Set([...Object.keys(members), ...tasks.flatMap((t) => t.assigneeIds ?? [])]))
            .filter(Boolean)
            .sort(),
    ];
    const owners = people.map((id) => (id ? members[id] || 'Team member' : 'Unassigned'));
    const rows = tasks.map((t) => {
        const assigned = t.assigneeIds ?? [];
        const owner = Math.max(0, people.indexOf(assigned[0]));
        return {
            ...t,
            c: ids.indexOf(t.clientId ?? ''),
            owner,
            multiple: assigned.length > 1 || (!!assigned.length && !owner),
            mine: assigned.includes(userId),
            done: t.status === 'done',
            workflow: t.status === 'in_progress' ? 'In progress' : 'To do',
            priority: t.priority[0].toUpperCase() + t.priority.slice(1),
            due: t.dueDate ?? '',
        };
    });
    type Row = (typeof rows)[number];
    async function save(transform: (rows: Row[]) => Row[]) {
        if (busy.current) return 0;
        const next = transform(rows);
        const changes = next.flatMap((item, i) => (item !== rows[i] ? [i] : []));
        if (!changes.length || changes.length > 100) return 0;
        busy.current = true;
        setSaving(true);
        report('');
        let count = 0;
        const skipped: string[] = [];
        try {
            for (const i of changes) {
                const t = tasks[i],
                    before = rows[i],
                    after = next[i];
                if (!t || t.id !== after.id || t.organizationId !== organizationId) continue;
                if (after.done && !before.done) {
                    open(t, true);
                    continue;
                }
                const patch: Parameters<typeof updateTask>[1] = { updatedBy: userId };
                if (after.done !== before.done || after.workflow !== before.workflow)
                    patch.status = after.workflow === 'In progress' ? 'in_progress' : 'todo';
                if (after.due !== before.due) patch.dueDate = after.due || null;
                if (after.priority !== before.priority)
                    patch.priority = after.priority.toLowerCase() as Task['priority'];
                if (after.owner !== before.owner && !before.multiple)
                    patch.assigneeIds = after.owner ? [people[after.owner]] : [];
                try {
                    const res = await updateTask(t.id, patch, t);
                    if (!res.success || !res.data) {
                        skipped.push(t.title);
                        continue;
                    }
                    updated(res.data);
                    count++;
                } catch {
                    skipped.push(t.title);
                }
            }
            if (skipped.length)
                report(
                    'Could not save ' +
                        skipped.length +
                        ' task(s). Refresh to check for changes. ' +
                        skipped.slice(0, 3).join(', '),
                );
            return count;
        } finally {
            setSaving(false);
            busy.current = false;
        }
    }
    if (client === null) {
        return (
            <section>
                <h1>Task management</h1>
                <article>
                    <p role="status">This client filter is unavailable or matches more than one client.</p>
                    <button className="action" onClick={() => select(-1)}>
                        Clear client filter
                    </button>
                </article>
            </section>
        );
    }
    return (
        <section>
            <div className="title">
                <h1>Task management</h1>
                <div className="push" />
                {!relatedId && (
                    <Button icon={Plus} onClick={() => create(ids[client] || null)}>
                        New task
                    </Button>
                )}
            </div>
            {(linkedOnly || rows.some((row) => row.basecampTodoId && (client < 0 || row.c === client))) && (
                <div className="tabs">
                    <button aria-pressed={linkedOnly} onClick={toggleBasecamp}>
                        {linkedOnly ? 'Show all task sources' : 'Show Basecamp links only'}
                    </button>
                    {linkedOnly && <span role="status">Linked to Basecamp</span>}
                </div>
            )}
            {relatedId && (
                <div className="tabs">
                    <button
                        onClick={() =>
                            router.push('/deliverables?deliverable=' + encodeURIComponent(relatedId))
                        }
                    >
                        Open deliverable
                    </button>
                    <button onClick={() => router.push('/tasks?filter=all')}>
                        Clear linked tasks filter
                    </button>
                </div>
            )}
            {error && <p role="alert">{error}</p>}
            {saving && <p role="status">Saving changes…</p>}
            <div inert={saving}>
                <Tasks
                    classic={classic}
                    ids={ids}
                    tasks={rows}
                    linkedOnly={linkedOnly}
                    scope={linkedOnly ? rows.filter((t) => t.basecampTodoId) : rows}
                    c={client}
                    names={names}
                    owners={owners}
                    filter={filter}
                    T={setFilter}
                    today={localDateKey()}
                    storageKey={organizationId + ':' + userId}
                    go={(page: number, i: number) =>
                        page === 2 ? select(i) : router.push('/workspace/' + encodeURIComponent(ids[i]))
                    }
                    edit={(row: Row) => open(tasks[rows.indexOf(row)])}
                    U={save}
                    Logo={({ c }: { c: number }) => <Mark client={byId.get(ids[c])} name={names[c]} />}
                />
            </div>
        </section>
    );
}
