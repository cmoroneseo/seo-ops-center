'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowUpRight, CheckSquare, Layers, Search } from 'lucide-react';
import { labels } from '../approvals-v2/Shared';
import { groups, typeLabel, type summarizeRows } from '@/lib/approvals-v2/list';
import { reviewFilters, reviewSuffix, reviewTypes } from '@/lib/dashboard/approval-links';
import { clientSectionHref } from '@/lib/dashboard/work';
import type { Task } from '@/lib/types';

type Results = Pick<ReturnType<typeof summarizeRows>, 'rows' | 'counts' | 'nextCursor'>;
type Props = { clientId: string; tasks: Task[] | null; days: number };

export function ApprovalQueue(props: Props) {
    const query = useSearchParams();
    const filters = reviewFilters(query);
    return <Queue key={reviewSuffix(filters)} {...props} filters={filters} />;
}

function Queue({ clientId, tasks, days, filters }: Props & { filters: ReturnType<typeof reviewFilters> }) {
    const router = useRouter();
    const [stack, page] = useState(['']);
    const [result, setResult] = useState<Results | null>(null);
    const [error, fail] = useState('');
    const [retry, reload] = useState(0);
    const { review, reviewQ, reviewType } = filters;
    const params = new URLSearchParams({
        workspace: '1',
        client: clientId,
        sort: 'updated',
        q: reviewQ,
        type: reviewType,
        status: review,
        cursor: stack.at(-1)!,
    });
    const path = '/api/approval-requests?' + params;
    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const res = await fetch(path, { cache: 'no-store', signal: controller.signal });
                if (res.status === 403 || res.status === 401) {
                    if (!controller.signal.aborted) fail('Staff access is required to view approvals.');
                    return;
                }
                if (!res.ok) throw Error();
                const body: Results = await res.json();
                if (!body.counts || !body.rows.every((row) => row.client.id === clientId)) throw Error();
                if (!controller.signal.aborted) setResult(body);
            } catch {
                if (!controller.signal.aborted) fail('Could not load client approvals.');
            }
        }
        void load();
        return () => controller.abort();
    }, [clientId, path, retry]);
    const jump = (next: string[]) => {
        setResult(null);
        fail('');
        page(next);
    };
    const change = (patch: Partial<typeof filters>) =>
        router.replace(
            clientSectionHref(clientId, 'approvals', days) + reviewSuffix({ ...filters, ...patch }),
            { scroll: false },
        );
    const related = new Map(tasks?.filter((t) => t.clientId === clientId).map((t) => [t.id, t]));
    const total = result && groups.reduce((sum, k) => sum + result.counts[k], 0);
    const suffix = '?from=workspace' + (days === 7 ? '&days=7' : '') + reviewSuffix(filters);
    return (
        <article className="approvalQueue">
            <div className="queueHeading">
                <div>
                    <h2>Content approvals</h2>
                    <p>Most recently updated first</p>
                </div>
                <Link className="action" href={clientSectionHref(clientId, 'briefs', days)}>
                    Briefs
                </Link>
                <Link className="action" href={clientSectionHref(clientId, 'reports', days)}>
                    Reports
                </Link>
                <Link className="action blue" href={'/approvals?client=' + encodeURIComponent(clientId)}>
                    Manage approvals <ArrowUpRight />
                </Link>
            </div>
            <div className="stages" role="group" aria-label="Approval status">
                {(['', ...groups] as const).map((g) => (
                    <button key={g} aria-pressed={review === g} onClick={() => change({ review: g })}>
                        {g ? labels[g] : 'All'} <b>{(g ? result?.counts[g] : total) ?? '–'}</b>
                    </button>
                ))}
            </div>
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    change({ reviewQ: String(new FormData(e.currentTarget).get('q') ?? '').trim() });
                }}
            >
                <input
                    type="search"
                    name="q"
                    aria-label="Search approvals"
                    placeholder="Search approvals"
                    maxLength={200}
                    defaultValue={reviewQ}
                />
                <button className="action" aria-label="Submit search">
                    <Search />
                </button>
                <select
                    aria-label="Content type"
                    value={reviewType}
                    onChange={(e) => change({ reviewType: e.target.value })}
                >
                    <option value="">All content</option>
                    {Object.entries(reviewTypes).map(([key, value]) => (
                        <option key={key} value={key}>
                            {value}
                        </option>
                    ))}
                </select>
                {(review || reviewType || reviewQ) && (
                    <button
                        type="button"
                        className="action"
                        onClick={() => change({ review: '', reviewType: '', reviewQ: '' })}
                    >
                        Clear filters
                    </button>
                )}
            </form>
            {error ? (
                <div role="alert">
                    {error}{' '}
                    <button
                        className="action"
                        onClick={() => {
                            fail('');
                            reload(retry + 1);
                        }}
                    >
                        Retry
                    </button>
                </div>
            ) : !result ? (
                <p role="status">Loading approvals…</p>
            ) : !result.rows.length ? (
                <p role="status">
                    {review || reviewType || reviewQ || stack.length > 1
                        ? 'No matching approvals.'
                        : 'No active requests for this client.'}
                </p>
            ) : (
                result.rows.map((row) => {
                    const task = row.taskId ? related.get(row.taskId) : undefined;
                    return (
                        <section key={row.id}>
                            <div>
                                <Link
                                    className="requestTitle"
                                    href={'/approvals/' + encodeURIComponent(row.id) + suffix}
                                >
                                    {row.title || 'Untitled request'} <ArrowUpRight />
                                </Link>
                                <p>
                                    {typeLabel(row)} · {row.itemCount}{' '}
                                    {row.itemCount === 1 ? 'item' : 'items'} ·{' '}
                                    {row.owner?.name || row.botName || 'Unassigned'}
                                </p>
                                {task && (
                                    <div className="related">
                                        <Link href={'/tasks?task=' + encodeURIComponent(task.id)}>
                                            <CheckSquare />
                                            {task.title}
                                        </Link>
                                        {task.deliverableId && (
                                            <Link
                                                href={
                                                    '/deliverables?deliverable=' +
                                                    encodeURIComponent(task.deliverableId)
                                                }
                                            >
                                                <Layers />
                                                Deliverable
                                            </Link>
                                        )}
                                    </div>
                                )}
                            </div>
                            <div>
                                <strong data-stage={row.group}>{labels[row.group]}</strong>
                                <p>
                                    {row.linkState === 'none'
                                        ? 'No review link'
                                        : 'Review link ' + row.linkState}
                                </p>
                            </div>
                            <time dateTime={row.updatedAt}>
                                {new Date(row.updatedAt).toLocaleDateString('en-US', {
                                    month: 'short',
                                    day: 'numeric',
                                    year: 'numeric',
                                })}
                            </time>
                        </section>
                    );
                })
            )}
            {(stack.length > 1 || result?.nextCursor) && (
                <div className="queuePages">
                    <button
                        className="action"
                        disabled={stack.length === 1}
                        onClick={() => jump(stack.slice(0, -1))}
                    >
                        Previous
                    </button>
                    Page {stack.length}
                    <button
                        className="action"
                        disabled={!result?.nextCursor}
                        onClick={() => jump([...stack, result!.nextCursor!])}
                    >
                        Next
                    </button>
                </div>
            )}
        </article>
    );
}
