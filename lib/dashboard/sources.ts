import type { DashboardModel } from '../agency-dashboard/portfolio';
import type { ClientIntegration, IntegrationService } from '../types';
import type { Ga4CardView } from '../agency-dashboard/ga4';

export function analyticsFor(model: DashboardModel | undefined, id: string) {
    const extra = model?.analyticsOnly;
    const separate = extra?.cards.find((c) => c.clientId === id)?.ga4;
    return separate && extra
        ? { ga: separate, dates: extra }
        : { ga: model?.cards.find((c) => c.clientId === id)?.ga4, dates: model };
}
export type Source = IntegrationService | 'basecamp';
export type SourceState = { label: string; tone: 'good' | 'warn' | 'neutral'; synced?: string };
export const unavailable: SourceState = { label: 'Unavailable', tone: 'neutral' };
export const restricted: SourceState = { label: 'Restricted', tone: 'neutral' };
export function connection(row?: ClientIntegration): SourceState {
    if (!row || row.syncStatus === 'disconnected') return { label: 'Not connected', tone: 'neutral' };
    const synced = row.lastSyncedAt;
    if (row.connectionHealth || row.syncStatus === 'error')
        return { label: 'Needs attention', tone: 'warn', synced };
    if (
        row.needsPropertySetup ||
        row.syncStatus === 'pending_setup' ||
        (row.service === 'gsc' && !row.selectedProperty)
    )
        return { label: 'Finish setup', tone: 'warn', synced };
    return row.syncStatus === 'active' ? { label: 'Connected', tone: 'good', synced } : unavailable;
}
export function projectState(source: 'semrush' | 'basecamp', data: Record<string, unknown>): SourceState {
    if (source === 'semrush') {
        if (typeof data.accountConfigured !== 'boolean') return unavailable;
        if (!data.accountConfigured) return { label: 'Account not set', tone: 'neutral' };
        return data.projectId
            ? { label: 'Project linked', tone: 'good' }
            : { label: 'Select project', tone: 'warn' };
    }
    if (typeof data.basecamp_sync_enabled !== 'boolean') return unavailable;
    if (!data.basecamp_sync_enabled) return { label: 'Sync off', tone: 'neutral' };
    return data.basecamp_project_id
        ? { label: 'Sync enabled', tone: 'good' }
        : { label: 'Select project', tone: 'warn' };
}
export const analyticsMetrics = ['organicSessions', 'keyEvents'] as const;
export function analyticsStats(ga: Ga4CardView, days: number, prior?: Ga4CardView) {
    return analyticsMetrics.map((key) => {
        const m = ga.metrics[key],
            a = ga.series[key];
        const complete =
            prior?.mapped &&
            !prior.unavailable &&
            [a, prior.series[key]].every(
                (list) => list.length === days && list.every((n) => n != null && Number.isFinite(n)),
            );
        return {
            value: m.value,
            delta: complete && !ga.changeNote && m.change != null ? m.change * 100 : null,
            a,
            b: prior?.mapped && !prior.unavailable ? prior.series[key] : [],
        };
    });
}
export function measurementIssue(ga: Ga4CardView | undefined, days: number, prior?: Ga4CardView) {
    if (!ga?.mapped || ga.unavailable || ga.changeNote) return;
    const [sessions, events] = analyticsStats(ga, days, prior);
    if (
        sessions.delta == null ||
        sessions.delta < 0 ||
        events.delta == null ||
        events.delta >= 0 ||
        sessions.value == null ||
        events.value == null ||
        !ga.metrics.keyEvents.previous ||
        !ga.metrics.organicSessions.previous
    )
        return;
    return (
        'Organic sessions ' +
        ga.metrics.organicSessions.previous.toLocaleString('en-US') +
        ' → ' +
        sessions.value.toLocaleString('en-US') +
        ' · All-channel key events ' +
        ga.metrics.keyEvents.previous.toLocaleString('en-US') +
        ' → ' +
        events.value.toLocaleString('en-US') +
        ' · Last ' +
        days +
        ' days vs previous ' +
        days +
        ' days'
    );
}
export function sourceHref(clientId: string, source: 'analytics' | 'connections', days: number) {
    return '/workspace/' + encodeURIComponent(clientId) + '?tab=overview&source=' + source + '&days=' + days;
}
