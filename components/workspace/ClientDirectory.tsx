'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
    ArrowDown,
    ArrowUp,
    ArrowUpDown,
    ArrowUpRight,
    Building2,
    CheckCircle2,
    CircleAlert,
    Clock3,
    Columns3,
    List,
} from 'lucide-react';
import { directoryRows, type DirectorySort, type Health, type Summaries } from '@/lib/workspace/directory';
import type { ClientProject } from '@/lib/types';
import { ClientAvatar } from './EditClientPanel';

const columns = [
    ['clientName', 'Client'],
    ['health', 'Health'],
    ['openTasks', 'Open tasks'],
    ['overdueTasks', 'Overdue'],
    ['nextDueDate', 'Next due'],
    ['accountManager', 'Manager'],
] as const;

interface DirectoryProps {
    clients: ClientProject[];
    summaries?: Summaries;
    reset: () => void;
    retry: () => void;
    fullTable: ReactNode;
}

export function ClientDirectory({ clients, summaries, reset, retry, fullTable }: DirectoryProps) {
    const [health, setHealth] = useState<Health | null>(null);
    const [full, setFull] = useState(false);
    const [sort, setSort] = useState<{ key: DirectorySort; ascending: boolean }>({
        key: 'clientName',
        ascending: true,
    });
    const rows = directoryRows(clients, summaries, summaries ? health : null, sort.key, sort.ascending);
    return (
        <section className="ops-directory" aria-label="Client portfolio">
            {!full && (
                <div className="ops-health" role="group" aria-label="Filter by client health">
                    {([null, 'Healthy', 'Watch', 'Critical'] as const).map((item, i) => {
                        const Icon = [Building2, CheckCircle2, Clock3, CircleAlert][i];
                        return (
                            <button
                                key={item ?? 'all'}
                                data-health={item}
                                disabled={!!item && !summaries}
                                aria-pressed={item === (summaries ? health : null)}
                                onClick={() => setHealth(item === health ? null : item)}
                            >
                                <span>
                                    <Icon size={17} />
                                    {item ?? 'All results'}
                                </span>
                                <strong>
                                    {item
                                        ? summaries
                                            ? clients.filter((c) => summaries[c.id]?.health === item).length
                                            : '—'
                                        : clients.length}
                                </strong>
                            </button>
                        );
                    })}
                </div>
            )}
            {!summaries && (
                <p role="status">
                    Health and task counts are unavailable. <button onClick={retry}>Retry</button>
                </p>
            )}
            <div className="ops-directory-head">
                <h2>
                    {full ? 'All columns' : 'Client overview'} <small>{full ? clients.length : rows.length}</small>
                </h2>
                <button onClick={() => setFull(!full)}>
                    {full ? <List size={16} /> : <Columns3 size={16} />}
                    {full ? 'Overview' : 'All columns & time logs'}
                </button>
            </div>
            {full ? (
                fullTable
            ) : rows.length === 0 ? (
                <div className="ops-empty">
                    <p>No clients match this view.</p>
                    <button
                        onClick={() => {
                            setHealth(null);
                            reset();
                        }}
                    >
                        Clear filters
                    </button>
                </div>
            ) : (
                <div className="ops-directory-scroll" tabIndex={0} role="region" aria-label="Sortable client list">
                    <table>
                        <thead>
                            <tr>
                                {columns.map(([key, label]) => {
                                    const current = key === sort.key;
                                    const Icon = !current ? ArrowUpDown : sort.ascending ? ArrowUp : ArrowDown;
                                    return (
                                        <th
                                            scope="col"
                                            key={key}
                                            aria-sort={
                                                current ? (sort.ascending ? 'ascending' : 'descending') : undefined
                                            }
                                        >
                                            <button
                                                onClick={() =>
                                                    setSort({
                                                        key,
                                                        ascending: current
                                                            ? !sort.ascending
                                                            : !['openTasks', 'overdueTasks', 'health'].includes(
                                                                  key,
                                                              ),
                                                    })
                                                }
                                            >
                                                {label}
                                                <Icon size={13} />
                                            </button>
                                        </th>
                                    );
                                })}
                                <th scope="col">Performance</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((client) => {
                                const summary = summaries?.[client.id];
                                const url = '/workspace/' + encodeURIComponent(client.id);
                                return (
                                    <tr key={client.id}>
                                        <th scope="row">
                                            <Link href={url}>
                                                <span aria-hidden>
                                                    <ClientAvatar
                                                        name={client.clientName}
                                                        logoUrl={client.logoUrl}
                                                        size="sm"
                                                    />
                                                </span>
                                                <span>
                                                    {client.clientName}
                                                    <small>{client.domain || client.status}</small>
                                                </span>
                                            </Link>
                                        </th>
                                        <td>
                                            <span data-health={summary?.health}>{summary?.health ?? '—'}</span>
                                        </td>
                                        <td data-label="Open tasks">{summary?.openTasks ?? '—'}</td>
                                        <td data-label="Overdue" data-late={!!summary?.overdueTasks}>
                                            {summary?.overdueTasks ?? '—'}
                                        </td>
                                        <td data-label="Next due">
                                            {summary?.nextDueDate ? (
                                                <time dateTime={summary.nextDueDate}>
                                                    {new Date(
                                                        summary.nextDueDate + 'T12:00:00',
                                                    ).toLocaleDateString('en-US', {
                                                        month: 'short',
                                                        day: 'numeric',
                                                        year: 'numeric',
                                                    })}
                                                </time>
                                            ) : (
                                                '—'
                                            )}
                                        </td>
                                        <td data-label="Manager">{client.accountManager || 'Unassigned'}</td>
                                        <td>
                                            <Link
                                                href={url + '?tab=insights'}
                                                aria-label={'Search performance for ' + client.clientName}
                                            >
                                                Search <ArrowUpRight size={15} />
                                            </Link>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
