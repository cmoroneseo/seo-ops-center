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
export type SourceState = {
    label: string;
    tone: 'good' | 'warn' | 'neutral';
    synced?: string;
    hint?: string;
};
export const unavailable: SourceState = {
    label: 'Unavailable',
    tone: 'neutral',
    hint: 'Refresh status to try again.',
};
export const restricted: SourceState = {
    label: 'Restricted',
    tone: 'neutral',
    hint: 'An integration manager can check these settings.',
};
export function connection(row?: ClientIntegration): SourceState {
    if (!row || row.syncStatus === 'disconnected') return { label: 'Not connected', tone: 'neutral' };
    const synced = row.lastSyncedAt;
    if (row.connectionHealth)
        return {
            label: 'Reconnect',
            tone: 'warn',
            synced,
            hint:
                row.connectionHealth === 'reconnect_analytics'
                    ? 'Grant Analytics access in settings.'
                    : 'Sign in to Google again in settings.',
        };
    if (row.syncStatus === 'error')
        return {
            label: 'Needs attention',
            tone: 'warn',
            synced,
            hint: 'Review the last sync error in settings.',
        };
    if (
        row.needsPropertySetup ||
        row.syncStatus === 'pending_setup' ||
        (row.service === 'gsc' && !row.selectedProperty)
    )
        return {
            label: 'Finish setup',
            tone: 'warn',
            synced,
            hint: {
                gsc: 'Select a verified site.',
                ga4: 'Select an Analytics property.',
                gtm: 'Select a tag container.',
                gbp: 'Choose a business location.',
                ahrefs: 'Complete setup in settings.',
                semrush: 'Select a project.',
            }[row.service],
        };
    return row.syncStatus === 'active' ? { label: 'Connected', tone: 'good', synced } : unavailable;
}
export function projectState(source: 'semrush' | 'basecamp', data: Record<string, unknown>): SourceState {
    if (source === 'semrush') {
        if (typeof data.accountConfigured !== 'boolean') return unavailable;
        if (!data.accountConfigured)
            return {
                label: 'Account not set',
                tone: data.projectId ? 'warn' : 'neutral',
                hint: 'Ask an admin to configure Semrush for this organization.',
            };
        return typeof data.projectId === 'string' && /^[1-9]\d{0,15}$/.test(data.projectId)
            ? { label: 'Project linked', tone: 'good' }
            : {
                  label: 'Select project',
                  tone: 'warn',
                  hint: 'Choose a Position Tracking project in settings.',
              };
    }
    if (typeof data.basecamp_sync_enabled !== 'boolean') return unavailable;
    if (!data.basecamp_sync_enabled) return { label: 'Sync off', tone: 'neutral' };
    if (data.accountConfigured === false)
        return {
            label: 'Account not set',
            tone: 'warn',
            hint: 'Ask an admin to configure Basecamp before sending tasks.',
        };
    if (data.accountConfigured !== true) return unavailable;
    return ['string', 'number'].includes(typeof data.basecamp_project_id) &&
        /^[1-9]\d*$/.test(String(data.basecamp_project_id))
        ? { label: 'Sync enabled', tone: 'good' }
        : { label: 'Select project', tone: 'warn', hint: 'Choose a Basecamp project in settings.' };
}
export const analyticsMetrics = ['organicSessions', 'keyEvents'] as const;
export function analyticsStats(ga: Ga4CardView, days: number, prior?: Ga4CardView) {
    return analyticsMetrics.map((key) => {
        const m = ga.metrics[key],
            a = ga.series[key];
        const b = prior?.mapped && !prior.unavailable ? prior.series[key] : [];
        const measured = (series: typeof a) => series.filter(Number.isFinite).length;
        const currentDays = measured(a);
        const previousDays = measured(b);
        const status = !currentDays ? 'No current measurements'
            : !previousDays ? 'Previous period unavailable'
            : currentDays !== days || previousDays !== days
              ? `Partial comparison · current ${currentDays}/${days}, previous ${previousDays}/${days} days`
              : ga.changeNote || (m.change == null
                    ? m.previous === 0 ? 'Previous period was zero' : 'Comparison unavailable'
                    : null);
        return {
            value: m.value,
            delta: !status && m.change != null ? m.change * 100 : null,
            status,
            a,
            b,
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
type SearchCard = DashboardModel['cards'][number];
/**
 * Why a Search Console change must not be reported for this card, or null when
 * both windows are complete and final. A partial or preliminary current window
 * would otherwise read as a full-period drop.
 */
export function searchComparisonGap(card: SearchCard | undefined): string | null {
    if (!card?.currentTotals) return 'No Search Console measurements';
    if (card.preliminary) return 'Preliminary data';
    if (card.coverageLabel) return 'Partial coverage · ' + card.coverageLabel;
    if (card.changeNote) return card.changeNote;
    if (!card.previousTotals) return 'Previous period unavailable';
    return null;
}
export function sourceHref(clientId: string, source: 'analytics' | 'connections', days: number) {
    return '/workspace/' + encodeURIComponent(clientId) + '?tab=overview&source=' + source + '&days=' + days;
}
