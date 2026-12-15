'use client';
import { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
    recordInput,
    prompts,
    templates,
    ruleFor,
    dispositions,
    type Saved,
    type RecordInput,
} from '@/lib/dashboard/center-records';
import type { GtmEventRow } from '@/lib/reports/gtm-events';

const Task = dynamic(() => import('@/components/tasks/CreateTaskModal').then((m) => m.CreateTaskModal));
type Props = {
    preview: boolean;
    issues: string[];
    owner: { userId: string; organizationId: string };
    kind: Saved['kind'];
    name: string;
    subject: string;
    team: { name: string; id: string }[];
    week: string;
    entry?: string;
    entries: { id: string; date: string; hours: number; linked: boolean }[] | null;
    tasks: { id: string; title: string; tags: string[] }[] | null;
    events: GtmEventRow[];
    month?: string;
};
const api = '/api/operations/records';
export function Editor({
    preview,
    issues,
    owner,
    kind,
    name,
    subject,
    team,
    week,
    entries,
    entry,
    tasks,
    events,
    month,
}: Props) {
    const router = useRouter();
    const [records, set] = useState<Saved[] | undefined>(preview ? [] : undefined);
    const [simulated, simulate] = useState<string[]>([]);
    const [notice, say] = useState('');
    const [busy, lock] = useState(false);
    const [task, open] = useState<{ key: string; rule: string; assignee: string } | null>(null);
    const [key, choose] = useState(kind === 'checkin' ? week : kind === 'audit' ? entry || 'onboarding' : '');
    const [pack, select] = useState<keyof typeof templates>('Hospitality');
    const [reviewed, toggle] = useState(false);
    useEffect(() => {
        if (preview) return;
        const controller = new AbortController();
        fetch(api + '?' + new URLSearchParams({ kind, subject }), { signal: controller.signal, cache: 'no-store' })
            .then((r) => {
                if (!r.ok) throw Error();
                return r.json();
            })
            .then(set)
            .catch(() => {
                if (!controller.signal.aborted) say('Record storage unavailable. Saving is disabled.');
            });
        return () => controller.abort();
    }, [kind, subject, preview]);
    const latest = (id: string) => records?.find((r) => r.key === id);
    const current = latest(key);
    function pick(value: string) {
        choose(value);
        if (records) say('');
    }
    async function save(input: RecordInput) {
        if (!records || busy) return;
        if (!recordInput.safeParse(input).success) {
            say('Check the fields and enter a valid value.');
            return;
        }
        lock(true);
        say('');
        try {
            if (!preview) {
                const res = await fetch(api, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(input),
                });
                if (res.status === 409) {
                    say('A newer version exists. Copy your changes and refresh.');
                    return;
                }
                if (!res.ok) throw Error();
            }
            set([{ ...input, createdAt: new Date().toISOString(), revision: input.revision + 1 }, ...records]);
            choose(input.key);
            say(preview ? 'Preview updated.' : 'Saved for ' + name + '.');
        } catch {
            say('Save could not be confirmed. Refresh before retrying.');
        } finally {
            lock(false);
        }
    }
    const version = { subject, key, revision: current?.revision ?? 0 };
    const history = records?.filter((r) => r.key === key);
    const eventNames = Array.from(new Set([...events.map((e) => e.name), ...(records ?? []).map((r) => r.key)]));
    const weeks = Array.from(new Set([week, ...(records ?? []).map((r) => r.key)]))
        .sort()
        .reverse();
    const auditItems = [
        { id: 'onboarding', label: 'Onboarding review' },
        ...(entries ?? [])
            .filter((l) => !l.linked)
            .map((l) => ({ id: l.id, label: l.date + ' · ' + l.hours + 'h · ' + l.id.slice(0, 6) })),
    ];
    const active = key && auditItems.some((i) => i.id === key);
    const rule = current?.kind === 'event' ? current.body.rule : ruleFor(key);
    const assignee = current?.kind === 'event' ? current.body.assignee : owner.userId;
    const follow = (id: string, description: string, user: string) => {
        if (simulated.includes(id)) return <span>Follow-up simulated</span>;
        const found = tasks?.find((t) => t.tags.includes('verify:' + id));
        return found ? (
            <Link href="/tasks">Open task · {found.title}</Link>
        ) : (
            <button
                type="button"
                disabled={!tasks}
                onClick={() => open({ key: id, rule: description, assignee: user })}
            >
                Create follow-up
            </button>
        );
    };
    return (
        <div className="centerEditor">
            {preview && (
                <strong>
                    Preview · Use sample notes only. Saves and new tasks are simulated until you leave this view.
                </strong>
            )}
            <p role="status">{notice || (!records ? 'Loading saved records…' : 'Owner access only · ' + name)}</p>
            {kind === 'event' && (
                <>
                    <div className="centerList">
                        <h2>Event coverage {month && ' · ' + month}</h2>
                        <p>
                            {month
                                ? 'Counts from the latest available saved snapshot. A dash means the event was not listed.'
                                : 'No usable event snapshot in the last 12 reports.'}
                        </p>
                        {!tasks && <p>Task lookup unavailable. Follow-ups disabled.</p>}
                        <div className="centerScroll">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Event</th>
                                        <th>Prior</th>
                                        <th>Report month</th>
                                        <th>Definition</th>
                                        <th>Review</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {eventNames.map((id) => {
                                        const e = events.find((row) => row.name === id);
                                        const draft = latest(id);
                                        return (
                                            <tr key={id}>
                                                <td>
                                                    <button onClick={() => pick(id)}>{id}</button>
                                                </td>
                                                <td>{e?.prior ?? '—'}</td>
                                                <td>{e?.current ?? '—'}</td>
                                                <td>{draft ? 'Draft' : 'Observed'}</td>
                                                <td>
                                                    {follow(
                                                        id,
                                                        draft?.kind === 'event' ? draft.body.rule : ruleFor(id),
                                                        draft?.kind === 'event'
                                                            ? draft.body.assignee
                                                            : owner.userId,
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <div className="centerTools">
                            <strong>{issues.length ? 'Review suggested' : 'Client tracking review'}</strong>
                            {issues.map((issue) => (
                                <span key={issue}>{issue}</span>
                            ))}
                            {follow(
                                'tracking',
                                [
                                    ...issues,
                                    'Check Google Analytics 4, Search Console, GTM, call and form tracking for ' + name,
                                ].join('\n'),
                                owner.userId,
                            )}
                        </div>
                    </div>
                    <div className="centerList">
                        <h2>Industry templates</h2>
                        <p>Select an event to review its definition. Saving a draft leaves GTM unchanged.</p>
                        <div className="centerTools">
                            <select
                                aria-label="Industry"
                                value={pack}
                                onChange={(e) => select(e.target.value as keyof typeof templates)}
                            >
                                {Object.keys(templates).map((k) => (
                                    <option key={k}>{k}</option>
                                ))}
                            </select>
                            {templates[pack].map((id) => (
                                <button key={id} onClick={() => pick(id)}>
                                    {id}
                                </button>
                            ))}
                            <button onClick={() => pick('')}>Custom event</button>
                        </div>
                        <form
                            key={key + version.revision}
                            onSubmit={(e) => {
                                e.preventDefault();
                                const form = new FormData(e.currentTarget);
                                const id = String(form.get('event'));
                                if (!key && latest(id)) {
                                    pick(id);
                                    say('Existing definition opened.');
                                    return;
                                }
                                save({
                                    ...version,
                                    key: id,
                                    kind,
                                    body: { rule: String(form.get('rule')), assignee: String(form.get('owner')) },
                                });
                            }}
                        >
                            <label>
                                Event name
                                <input
                                    name="event"
                                    readOnly={!!key}
                                    required
                                    defaultValue={key}
                                    pattern="[a-zA-Z][a-zA-Z0-9_]{0,39}"
                                />
                            </label>
                            <label>
                                Responsible teammate
                                <select name="owner" defaultValue={assignee}>
                                    {team.map((m) => (
                                        <option key={m.id} value={m.id}>
                                            {m.name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                Verification rule
                                <textarea required name="rule" maxLength={500} defaultValue={key ? rule : ''} />
                            </label>
                            <button disabled={!records || busy}>Save draft</button>
                        </form>
                    </div>
                    {task && preview && (
                        <div className="centerList">
                            <h2>
                                Verify {task.key} · {name}
                            </h2>
                            <p>{task.rule}</p>
                            <p>Assigned to {team.find((m) => m.id === task.assignee)?.name || 'Unassigned'}</p>
                            <button
                                onClick={() => {
                                    simulate([...simulated, task.key]);
                                    say('Follow-up simulated. No notification sent.');
                                    open(null);
                                }}
                            >
                                Simulate follow-up
                            </button>
                            <button onClick={() => open(null)}>Cancel</button>
                        </div>
                    )}
                    {task && !preview && (
                        <Task
                            isOpen
                            organizationId={owner.organizationId}
                            currentUserId={owner.userId}
                            defaultClientId={subject}
                            defaultClientName={name}
                            defaultTitle={'Verify ' + task.key + ' · ' + name}
                            defaultDescription={task.rule}
                            defaultAssigneeIds={[task.assignee]}
                            defaultTags={['measurement', 'verify:' + task.key]}
                            onClose={() => open(null)}
                            onCreated={() => {
                                open(null);
                                say('Follow-up created.');
                                router.refresh();
                            }}
                        />
                    )}
                </>
            )}
            {kind === 'audit' && records && (
                <div className="centerList">
                    <h2>Review missing links · Week of {week}</h2>
                    <p>
                        Decisions apply only to this queue. Hours and Basecamp links stay unchanged.{' '}
                        <Link href="/timesheets">Open Timesheets →</Link>
                    </p>
                    {!entries && <p>Time entries unavailable.</p>}
                    <label>
                        <input type="checkbox" checked={reviewed} onChange={() => toggle(!reviewed)} /> Include
                        reviewed items
                    </label>
                    <div className="centerTools">
                        {auditItems.map((i) => {
                            const r = latest(i.id);
                            const state = r?.kind === 'audit' ? r.body.decision : 'Open';
                            return reviewed || state === 'Open' ? (
                                <button key={i.id} aria-pressed={i.id === key} onClick={() => pick(i.id)}>
                                    {i.label} · {state}
                                </button>
                            ) : null;
                        })}
                    </div>
                    {active ? (
                        <form
                            key={key + version.revision}
                            onSubmit={(e) => {
                                e.preventDefault();
                                const form = new FormData(e.currentTarget);
                                save({
                                    ...version,
                                    kind,
                                    body: {
                                        decision: form.get('decision') as (typeof dispositions)[number],
                                        reason: String(form.get('reason')),
                                    },
                                });
                            }}
                        >
                            <h2>{auditItems.find((i) => i.id === key)?.label}</h2>
                            <label>
                                Decision
                                <select
                                    name="decision"
                                    defaultValue={current?.kind === 'audit' ? current.body.decision : 'Open'}
                                >
                                    {dispositions.map((d) => (
                                        <option key={d}>{d}</option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                Reason
                                <textarea required name="reason" maxLength={1000} />
                            </label>
                            <button disabled={busy}>Save decision</button>
                        </form>
                    ) : (
                        <p>Entry no longer pending this week.</p>
                    )}
                </div>
            )}
            {kind === 'checkin' && records && (
                <div className="centerList">
                    <h2>Weekly conversation · {name}</h2>
                    <p>
                        Private to your owner account. For urgent issues, <Link href="/tasks">open Tasks now</Link>
                        . Notes stay here.
                    </p>
                    <label>
                        Week starting
                        <select value={key} onChange={(e) => pick(e.target.value)}>
                            {weeks.map((w) => (
                                <option key={w}>{w}</option>
                            ))}
                        </select>
                    </label>
                    <form
                        key={key + version.revision}
                        onSubmit={(e) => {
                            e.preventDefault();
                            const form = new FormData(e.currentTarget);
                            save({ ...version, kind, body: { notes: prompts.map((p) => String(form.get(p))) } });
                        }}
                    >
                        {prompts.map((p, i) => (
                            <label key={p}>
                                {p}
                                <textarea
                                    maxLength={4000}
                                    name={p}
                                    defaultValue={current?.kind === 'checkin' ? current.body.notes[i] : ''}
                                />
                            </label>
                        ))}
                        <button disabled={busy}>Save check-in</button>
                    </form>
                </div>
            )}
            {!!history?.length && (
                <details className="centerList">
                    <summary>Revision history ({history.length})</summary>
                    {history.map((r) => (
                        <p key={r.revision}>
                            {new Date(r.createdAt).toLocaleString()} ·{' '}
                            {r.kind === 'audit'
                                ? r.body.decision + ' · ' + r.body.reason
                                : r.kind === 'event'
                                  ? r.body.rule
                                  : r.body.notes
                                        .map((n, i) => n && prompts[i] + ' — ' + n)
                                        .filter(Boolean)
                                        .join(' · ')}
                        </p>
                    ))}
                </details>
            )}
        </div>
    );
}
