'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
    ArrowUpRight,
    RefreshCw,
    Search,
    ChartNoAxesColumnIncreasing,
    Tags,
    ListChecks,
    Globe,
    MapPin,
    ChartSpline,
} from 'lucide-react';
import type { ClientIntegration, Task } from '@/lib/types';
import type { DashboardModel } from '@/lib/agency-dashboard/portfolio';
import { formatGa4Metric } from '@/lib/agency-dashboard/ga4';
import {
    analyticsStats,
    analyticsFor,
    connection,
    projectState,
    restricted,
    unavailable,
    type Source,
    type SourceState,
} from '@/lib/dashboard/sources';

import { Graph } from './Graph';

export function Analytics({
    id,
    model,
    prior,
    days,
    loading,
    readOnly = false,
}: {
    readOnly?: boolean;
    id: string;
    model?: DashboardModel;
    prior?: DashboardModel;
    days: number;
    loading: boolean;
}) {
    const [metric, setMetric] = useState(0);
    const { ga, dates } = analyticsFor(model, id);
    const previous = analyticsFor(prior, id).ga;
    const usable = dates && ga?.mapped && !ga.unavailable && dates.buckets.length > 0;
    const base = '/workspace/' + encodeURIComponent(id);
    return (
        <div className="sourceView">
            <article>
                <h2>
                    Google Analytics 4{' '}
                    {!readOnly && (
                        <Link className="push" href={base + '?tab=integrations&setup=ga4'}>
                            GA4 settings <ArrowUpRight />
                        </Link>
                    )}
                </h2>
                {usable ? (
                    <div className="sourceSummary">
                        <div>
                            <span>All sessions</span>
                            <strong>{formatGa4Metric('sessions', ga.metrics.sessions.value)}</strong>
                        </div>
                        <div>
                            <span>Engagement rate</span>
                            <strong>
                                {formatGa4Metric('engagementRate', ga.metrics.engagementRate.value)}
                            </strong>
                        </div>
                        <div>
                            <span>Organic coverage</span>
                            <strong>
                                {ga.series.organicSessions.filter((n) => n != null).length} / {days}
                            </strong>
                        </div>
                    </div>
                ) : (
                    <p role="status">
                        {loading
                            ? 'Loading Analytics…'
                            : !ga
                              ? 'Analytics data is unavailable for this dashboard.'
                              : ga.unavailable
                                ? 'Analytics history is unavailable.'
                                : !ga.mapped
                                  ? 'Choose a GA4 property in settings to see client activity.'
                                  : 'No history for this period.'}
                    </p>
                )}
            </article>
            {usable && (
                <Graph
                    key={days}
                    analytics
                    stats={analyticsStats(ga, days, previous)}
                    dates={dates.buckets}
                    metric={metric}
                    onMetric={setMetric}
                    currentLabel={dates.currentLabel}
                    previousLabel={dates.previousLabel}
                />
            )}
            <article>
                <h2>
                    Event measurement
                    {!readOnly && (
                        <Link className="push" href={base + '?tab=overview&studio=reports&days=' + days}>
                            Open reports <ArrowUpRight />
                        </Link>
                    )}
                </h2>
                <p>
                    Key events include all channels.{' '}
                    {readOnly
                        ? 'The latest saved event coverage appears below when available.'
                        : 'Use the Event report block to compare GA4 events with live Google Tag Manager tags. Tag access is read-only.'}
                </p>
                {usable && ga.changeNote && <p>{ga.changeNote}</p>}
            </article>
        </div>
    );
}

const providers = [
    ['gsc', 'Google Search Console', Search, 'Search insights'],
    ['ga4', 'Google Analytics 4', ChartNoAxesColumnIncreasing, 'Performance'],
    ['gtm', 'Google Tag Manager', Tags, 'Event reports'],
    ['semrush', 'Semrush', ChartSpline, 'Keyword rankings'],
    ['basecamp', 'Basecamp', ListChecks, 'Linked tasks'],
    ['ahrefs', 'Ahrefs', Globe, 'Competitors'],
    ['gbp', 'Google Business Profile', MapPin, 'Settings'],
] as const;
export function Connections({
    id,
    org,
    tasks,
    days,
    readOnly = false,
    linkedCount,
}: {
    readOnly?: boolean;
    linkedCount?: number | null;
    id: string;
    org: string;
    tasks: Task[] | null;
    days: number;
}) {
    const [states, set] = useState<Partial<Record<Source, SourceState>>>({});
    const [attention, filter] = useState(false);
    const [revision, reload] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        const signal = controller.signal;
        set({});
        async function read(url: string) {
            const res = await fetch(url, {
                signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
                cache: 'no-store',
            });
            if (!res.ok) throw res.status;
            return res.json();
        }
        function apply(next: Partial<Record<Source, SourceState>>) {
            if (!signal.aborted) set((prev) => ({ ...prev, ...next }));
        }
        const failure = (status: unknown) => (status === 403 ? restricted : unavailable);
        const regular = ['gsc', 'ga4', 'gtm', 'ahrefs', 'gbp'] as const;
        void read('/api/integrations/status?' + new URLSearchParams({ clientId: id, orgId: org }))
            .then((data) => {
                const rows: ClientIntegration[] = data.integrations;
                if (!Array.isArray(rows) || rows.some((r) => r.clientId !== id || r.organizationId !== org))
                    throw Error();
                apply(
                    Object.fromEntries(
                        regular.map((key) => [key, connection(rows.find((r) => r.service === key))]),
                    ),
                );
            })
            .catch((e) => apply(Object.fromEntries(regular.map((key) => [key, failure(e)]))));
        for (const key of ['basecamp', 'semrush'] as const) {
            const url =
                key === 'semrush'
                    ? '/api/integrations/semrush?' + new URLSearchParams({ client: id, team: org })
                    : '/api/clients/' + encodeURIComponent(id) + '/basecamp-config';
            void read(url)
                .then((data) => apply({ [key]: projectState(key, data) }))
                .catch((e) => apply({ [key]: failure(e) }));
        }
        return () => controller.abort();
    }, [id, org, revision]);
    const base = '/workspace/' + encodeURIComponent(id);
    const settings = base + '?tab=integrations&days=' + days;
    const href = {
        gsc: base + '?tab=insights&days=' + days,
        ga4: base + '?tab=overview&source=analytics&days=' + days,
        gtm: base + '?tab=overview&studio=reports&days=' + days,
        basecamp: '/tasks?client=' + encodeURIComponent(id) + '&filter=all&basecamp=linked',
        semrush: base + '?tab=keyword-rankings&days=' + days,
        ahrefs: base + '?tab=overview&studio=competitors',
        gbp: settings + '&setup=gbp',
    };
    const concerns = providers.filter(([key]) => states[key]?.tone === 'warn' || states[key] === unavailable);
    const linked = readOnly
        ? linkedCount
        : tasks?.filter((t) => t.clientId === id && t.basecampTodoId).length;
    const pending = Object.keys(states).length < providers.length;
    return (
        <div className="sourceView">
            <article>
                <h2>
                    Client integrations
                    <button className="push" disabled={pending} onClick={() => reload((n) => n + 1)}>
                        <RefreshCw /> {pending ? 'Checking…' : 'Refresh status'}
                    </button>
                </h2>
                <p>Refresh checks saved settings only. It won’t contact providers or send tasks.</p>
                <div className="sourceFilters" role="group" aria-label="Filter integrations">
                    <button aria-pressed={!attention} onClick={() => filter(false)}>
                        All integrations <b>{providers.length}</b>
                    </button>
                    <button aria-pressed={attention} onClick={() => filter(true)}>
                        Needs attention <b>{pending ? '…' : concerns.length}</b>
                    </button>
                </div>
                {attention && !concerns.length && (
                    <p role="status">
                        {pending
                            ? 'Checking settings…'
                            : 'No setup or sync issues found in the available settings.'}
                    </p>
                )}
                {(attention ? concerns : providers).map(([key, name, Icon, action]) => {
                    const row = states[key];
                    const time = Date.parse(row?.synced ?? '');

                    const detail =
                        key === 'basecamp'
                            ? linked == null
                                ? 'Task count unavailable'
                                : linked + ' linked ' + (linked === 1 ? 'task' : 'tasks')
                            : key === 'gtm'
                              ? 'Read-only tags'
                              : key === 'semrush'
                                ? 'Position Tracking'
                                : Number.isFinite(time)
                                  ? 'Last sync ' +
                                    new Date(time).toLocaleString('en-US', {
                                        month: 'short',
                                        day: 'numeric',
                                        year: 'numeric',
                                        hour: 'numeric',
                                        minute: '2-digit',
                                        timeZoneName: 'short',
                                    })
                                  : 'No recorded sync';
                    return (
                        <div className="sourceRow" key={key}>
                            <Icon />
                            <div>
                                <strong>{name}</strong>
                                {row && row !== unavailable && row !== restricted && <small>{detail}</small>}
                                {row?.hint && <small className="sourceHint">{row.hint}</small>}
                            </div>
                            <span data-tone={row?.tone}>{row?.label ?? 'Checking…'}</span>
                            {!readOnly && (
                                <Link href={href[key]}>
                                    {action}
                                    <ArrowUpRight />
                                </Link>
                            )}
                            {!readOnly && key !== 'gbp' && row !== restricted && (
                                <Link
                                    aria-label={name + ' settings'}
                                    href={
                                        settings +
                                        '&setup=' +
                                        (key === 'gsc' ? 'search-console' : key) +
                                        (key === 'semrush' ? '#semrush-settings' : '')
                                    }
                                >
                                    Settings
                                </Link>
                            )}
                        </div>
                    );
                })}
                {!readOnly && (
                    <p>
                        <Link href={settings}>
                            Manage all integrations <ArrowUpRight />
                        </Link>
                    </p>
                )}
            </article>
        </div>
    );
}
