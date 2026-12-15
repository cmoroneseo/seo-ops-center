'use client';
import { useState } from 'react';
import { CenterNav, WeekNav } from './CenterNav';
import Link from 'next/link';
import { coverage, teamHours } from '@/lib/dashboard/centers';
import { Clock, Link2, TriangleAlert, Users } from 'lucide-react';
import './centers.css';

type Entry = {
    clientId: string;
    id: string;
    date: string;
    member: string;
    memberId: string;
    client: string;
    hours: number;
    title: string;
    linked: boolean;
};
type Client = { id: string; name: string; ga: string; gsc: string };
const review = (c: Client) => c.ga !== 'Recent sync' || c.gsc !== 'Recent sync';
const icons = [Clock, Link2, TriangleAlert, Users];
export function Centers({
    week,
    current,
    clients,
    logs,
}: {
    week: string[];
    current?: string;
    clients?: Client[] | null;
    logs?: Entry[] | null;
}) {
    const [query, search] = useState('');
    const [only, filter] = useState(false);
    const [day, pick] = useState('');
    const measurement = clients !== undefined;
    const match = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
    const totals = coverage(logs ?? []);
    const sources = clients?.filter((c) => match(c.name) && (!only || review(c)));
    const rows = logs?.filter(
        (l) => (!day || l.date === day) && (!only || !l.linked) && match([l.client, l.member, l.title].join(' ')),
    );
    const cards = clients
        ? [
              ['Active clients', clients.length],
              ['Both synced within 48h', clients.filter((c) => !review(c)).length],
              ['Needs review', clients.filter(review).length],
              ['Sync errors', clients.filter((c) => [c.ga, c.gsc].includes('Sync error')).length],
          ]
        : [
              ['Confirmed time', totals.hours + 'h'],
              ['Basecamp coverage', totals.percent],
              ['Missing links', totals.missing],
              ['Linked entries', totals.linked + ' / ' + logs?.length],
          ];
    return (
        <div className="approved opsCenters">
            <CenterNav week={current && week[0]} view={measurement ? 'measurement' : 'overview'} />
            <h1>{measurement ? 'Tracking health' : 'Operations overview'}</h1>
            {current && <WeekNav start={week[0]} current={current} />}
            {clients === null || logs === null ? (
                <p>Complete records unavailable. Reload to retry. Partial totals are hidden.</p>
            ) : (
                <>
                    <p>
                        {measurement
                            ? 'Active clients · A recent sync confirms data transfer only. Inspect each client for saved event coverage.'
                            : week[0] +
                              ' – ' +
                              week[6] +
                              ' · Pacific time · Confirmed entries only. Coverage counts entries linked through a matching Basecamp task.'}
                    </p>
                    <div className="centerTiles">
                        {cards.map(([label, value], i) => {
                            const Icon = icons[i];
                            return (
                                <div key={label}>
                                    <Icon size={17} />
                                    {label}
                                    <strong>{value}</strong>
                                </div>
                            );
                        })}
                    </div>
                    {logs && (
                        <div className="centerDays">
                            {week.map((d) => {
                                const hours = coverage(logs.filter((l) => l.date === d)).hours;
                                return (
                                    <button
                                        key={d}
                                        aria-pressed={day === d}
                                        onClick={() => pick(day === d ? '' : d)}
                                    >
                                        {new Date(d).toLocaleDateString('en-US', {
                                            weekday: 'short',
                                            day: 'numeric',
                                            timeZone: 'UTC',
                                            month: 'short',
                                        })}
                                        <strong>{hours}h</strong>
                                        <span
                                            style={{
                                                width: (totals.hours ? (100 * hours) / totals.hours : 0) + '%',
                                            }}
                                        />
                                    </button>
                                );
                            })}
                        </div>
                    )}
                    {logs && logs.length > 0 && (
                        <details className="centerList teamHours" open>
                            <summary>Team hours by day</summary>
                            <div className="centerScroll">
                                <table aria-label="Team hours by day">
                                    <thead><tr>
                                        <th scope="col">Team member</th>
                                        {week.map(d => <th scope="col" key={d}>
                                            {new Date(d).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}
                                        </th>)}
                                        <th scope="col">Week</th>
                                    </tr></thead>
                                    <tbody>
                                        {Array.from(teamHours(logs), ([id, person]) => (
                                            <tr key={id}>
                                                <th scope="row">{person.name}</th>
                                                {week.map(d => <td key={d}>
                                                    {person.days.has(d) ? person.days.get(d)! / 100 : '—'}
                                                </td>)}
                                                <td><strong>{person.total / 100}</strong></td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <p>All confirmed entries for the week. A dash means no confirmed entry.</p>
                        </details>
                    )}
                    <div className="centerList">
                        <div className="centerTools">
                            <h2>{measurement ? 'Source coverage' : day || 'Weekly ledger'}</h2>
                            <input
                                type="search"
                                aria-label="Search records"
                                placeholder={measurement ? 'Search clients' : 'Client, teammate or task'}
                                value={query}
                                onChange={(e) => search(e.target.value)}
                            />
                            <label>
                                <input type="checkbox" checked={only} onChange={(e) => filter(e.target.checked)} />{' '}
                                {measurement ? 'Needs review' : 'Missing links'}
                            </label>
                        </div>
                        <div className="centerScroll">
                            <table>
                                <thead>
                                    <tr>
                                        {(measurement
                                            ? ['Client', 'Google Analytics 4', 'Search Console', 'Events & setup']
                                            : ['Day', 'Team member', 'Client', 'Task', 'Hours', 'Basecamp']
                                        ).map((h) => (
                                            <th key={h}>{h}</th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {sources?.map((c) => (
                                        <tr key={c.id}>
                                            <td>{c.name}</td>
                                            {[c.ga, c.gsc].map((s, i) => (
                                                <td key={i}>
                                                    <span data-good={s === 'Recent sync'}>{s}</span>
                                                </td>
                                            ))}
                                            <td>
                                                <Link href={'/operations?view=event&subject=' + c.id}>
                                                    Events & tasks
                                                </Link>{' '}
                                                ·{' '}
                                                <a
                                                    href={
                                                        '/experience?panel=integrations&client=' +
                                                        encodeURIComponent(c.id)
                                                    }
                                                >
                                                    Inspect →
                                                </a>
                                            </td>
                                        </tr>
                                    ))}
                                    {rows?.map((l) => (
                                        <tr key={l.id}>
                                            <td>{l.date}</td>
                                            <td>{l.member}</td>
                                            <td>{l.client}</td>
                                            <td>{l.title}</td>
                                            <td>{l.hours}</td>
                                            <td>
                                                {l.linked ? (
                                                    <span data-good="true">Linked</span>
                                                ) : (
                                                    <Link
                                                        href={
                                                            '/operations?view=audit&subject=' +
                                                            l.clientId +
                                                            '&entry=' +
                                                            l.id + '&week=' + week[0]
                                                        }
                                                    >
                                                        Review entry →
                                                    </Link>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {!(sources?.length || rows?.length) && <p>No matching records.</p>}
                    </div>
                </>
            )}
        </div>
    );
}
