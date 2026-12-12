'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
    ArrowRight,
    ArrowUpRight,
    CalendarDays,
    ChartNoAxesCombined,
    CheckCircle2,
    Clock3,
    Layers,
    Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAgencyDashboardEnabled } from '@/components/agency-dashboard/use-enabled';
import { dashboardWorkload } from '@/lib/dashboard/workload';
import { localDateKey } from '@/lib/tasks/my-tasks';
import type { Task, Deliverable } from '@/lib/types';

interface OverviewProps {
    tasks: Task[];
    deliverables: Deliverable[];
    firstName: string | null;
    members: number;
    upcoming: ReactNode;
    time: ReactNode;
}

export function AgencyOverview({ tasks, deliverables, firstName, members, upcoming, time }: OverviewProps) {
    const showSearch = useAgencyDashboardEnabled();
    const [selected, setSelected] = useState<string>();
    const today = localDateKey();
    const stats = dashboardWorkload(tasks, deliverables, today);
    const day = stats.dates.find((d) => d.date === selected);
    const maximum = Math.max(1, ...stats.dates.map((d) => d.tasks.length));
    const total = stats.dates.reduce((sum, d) => sum + d.tasks.length, 0);
    const metrics = [
        {
            label: 'Completed tasks',
            icon: CheckCircle2,
            count: stats.done,
            total: tasks.length,
            href: '/tasks?filter=done',
        },
        {
            label: 'Delivered',
            icon: Layers,
            count: stats.delivered,
            total: deliverables.length,
            href: '/deliverables',
        },
        {
            label: 'Due today',
            icon: CalendarDays,
            count: stats.dates[0].tasks.length,
            href: '/tasks?filter=today',
        },
        { label: 'Overdue', icon: Clock3, count: stats.overdue, href: '/tasks?filter=overdue' },
    ];
    return (
        <div className="ops-overview">
            <div className="ops-heading">
                <div>
                    <h1>Overview</h1>
                    <p>Welcome back{firstName ? ', ' + firstName : ''}.</p>
                </div>
                <div className="ops-actions">
                    {showSearch && (
                        <Button variant="outline" asChild>
                            <Link href="/agency">
                                <ChartNoAxesCombined />
                                Search performance
                            </Link>
                        </Button>
                    )}
                    <Button asChild>
                        <Link href="/tasks?filter=mine">
                            My tasks <ArrowRight />
                        </Link>
                    </Button>
                </div>
            </div>
            <section className="ops-panel" aria-label="Agency workload">
                <div className="ops-metrics">
                    {metrics.map(({ label, icon: Icon, count, total, href }) => (
                        <Link key={label} href={href}>
                            <span>
                                <Icon size={17} />
                                {label}
                            </span>
                            <strong>
                                {count.toLocaleString()}
                                {total !== undefined && <small> of {total.toLocaleString()}</small>}
                                {total !== undefined && total > 0 && (
                                    <small className="ops-percent">{Math.round((100 * count) / total)}%</small>
                                )}
                            </strong>
                        </Link>
                    ))}
                </div>
                <div className="ops-schedule">
                    <div className="ops-row">
                        <h2>Upcoming deadlines</h2>
                        <span>
                            {total} open {total === 1 ? 'task' : 'tasks'} · Next 7 days
                        </span>
                    </div>
                    <div className="ops-bars" role="group" aria-label="Filter open tasks by deadline">
                        {stats.dates.map(({ date, tasks }, i) => {
                            const deadline = new Date(date + 'T12:00:00');
                            const weekday = deadline.toLocaleDateString('en-US', { weekday: 'short' });
                            const label = deadline.toLocaleDateString('en-US', {
                                weekday: 'long',
                                month: 'short',
                                day: 'numeric',
                            });
                            return (
                                <button
                                    key={date}
                                    type="button"
                                    aria-pressed={day?.date === date}
                                    aria-label={label + ', ' + tasks.length + ' open tasks'}
                                    onClick={() => setSelected(day?.date === date ? undefined : date)}
                                >
                                    <strong>{tasks.length}</strong>
                                    <i
                                        style={{
                                            height: tasks.length ? (tasks.length / maximum) * 72 + '%' : '2px',
                                        }}
                                    />
                                    <span>
                                        {i === 0 ? (
                                            'Today'
                                        ) : (
                                            <>
                                                {weekday} <time dateTime={date}>{deadline.getDate()}</time>
                                            </>
                                        )}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                    {day && (
                        <div className="ops-day" aria-live="polite">
                            <div className="ops-row">
                                <h2>
                                    Due{' '}
                                    {new Date(day.date + 'T12:00:00').toLocaleDateString('en-US', {
                                        month: 'short',
                                        day: 'numeric',
                                    })}
                                </h2>
                                <button onClick={() => setSelected(undefined)}>Clear selection</button>
                            </div>
                            {day.tasks.length === 0 && <p>No open tasks due.</p>}
                            {day.tasks.map((t) => (
                                <Link
                                    className="ops-row"
                                    key={t.id}
                                    href={'/tasks?task=' + encodeURIComponent(t.id)}
                                >
                                    {t.title}
                                    <span>{t.clientName}</span>
                                </Link>
                            ))}
                        </div>
                    )}
                </div>
            </section>
            <div className="ops-grid">
                <div className="ops-upcoming">{upcoming}</div>
                <section className="ops-panel ops-queue">
                    <h2>Needs attention</h2>
                    <Link href="/tasks?filter=unassigned">
                        Unassigned tasks <strong>{stats.unassigned}</strong>
                    </Link>
                    <Link href="/tasks?filter=no_due_date">
                        Missing due date <strong>{stats.undated}</strong>
                    </Link>
                    <h2>Task progress</h2>
                    <Link href="/tasks?filter=todo">
                        To do <strong>{stats.todo}</strong>
                    </Link>
                    <Link href="/tasks?filter=in_progress">
                        In progress <strong>{stats.started}</strong>
                    </Link>
                    <Link href="/settings">
                        <Users size={16} /> Team members <strong>{members}</strong>
                    </Link>
                </section>
                <div className="ops-time">{time}</div>
                <section className="ops-panel ops-queue">
                    <h2>Deliverables</h2>
                    <Link href="/deliverables">
                        In progress or review <strong>{stats.underway}</strong>
                    </Link>
                    <Link href="/deliverables">
                        Pending <strong>{stats.pending}</strong>
                    </Link>
                    <Link href="/deliverables">
                        All deliverables <ArrowUpRight size={16} />
                    </Link>
                </section>
            </div>
        </div>
    );
}
