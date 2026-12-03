import { keywordTrackingEnabled } from '../keyword-tracking/flag';
import { loadTrackedKeywordGsc } from '../keyword-tracking/gsc-read';
import type { SearchReportingAdmin } from '../search-reporting/load';
import { ptToday } from '../sync/months';
import {
    positionTrackingModel,
    positionTrackingWindows,
    type PositionHistoryDay,
    type PositionTrackingRange,
    type PositionTrackingReport,
} from './position-tracking';

export type PositionTrackingLoadResult =
    | { ok: true; report: PositionTrackingReport }
    | { ok: false; status: 404 | 500; error: string };

const MAX_META_ROWS = 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function loadPositionTrackingReport(input: {
    db: SearchReportingAdmin;
    organizationId: string;
    clientId: string;
    range: PositionTrackingRange;
    now: Date;
}): Promise<PositionTrackingLoadResult> {
    if (!keywordTrackingEnabled()) return { ok: false, status: 404, error: 'Position tracking is unavailable.' };
    const { db, organizationId, clientId } = input;
    try {
        const client = await db.from('clients').select('id')
            .eq('organization_id', organizationId).eq('id', clientId).maybeSingle();
        if (client.error) throw new Error();
        if (!client.data) return { ok: false, status: 404, error: 'Client not found.' };

        const scope = (table: string, columns: string) => db.from(table).select(columns)
            .eq('organization_id', organizationId).eq('client_id', clientId);
        const targets = await scope('tracking_targets', 'id, retired_at')
            .eq('engine', 'gsc').range(0, MAX_META_ROWS - 1);
        if (targets.error || targets.data == null || targets.data.length >= MAX_META_ROWS) throw new Error();
        const liveTarget = (targets.data as { id: string; retired_at: string | null }[])
            .find(target => target.retired_at == null);
        if (!liveTarget) return { ok: true, report: { state: 'no_keywords' } };

        const keywords = await scope('tracked_keywords', 'id, keyword')
            .eq('target_id', liveTarget.id).eq('active', true)
            .order('id', { ascending: true }).range(0, MAX_META_ROWS - 1);
        if (keywords.error || keywords.data == null || keywords.data.length >= MAX_META_ROWS) throw new Error();
        const references = keywords.data as { id: string; keyword: string }[];
        if (!references.length) return { ok: true, report: { state: 'no_keywords' } };

        const integration = await scope('client_integrations', 'site_url:credentials->>site_url')
            .eq('service', 'gsc').maybeSingle();
        if (integration.error) throw new Error();
        const property = (integration.data as { site_url?: unknown } | null)?.site_url;
        if (typeof property !== 'string' || !property.trim()) {
            return { ok: true, report: { state: 'disconnected' } };
        }

        const today = ptToday(input.now);
        const days = await scope('gsc_history_days', 'data_date, is_incomplete, query_limited')
            .eq('property', property.trim()).eq('search_type', 'web').lte('data_date', today)
            .order('data_date', { ascending: false }).range(0, MAX_META_ROWS - 1);
        if (days.error || days.data == null || days.data.length >= MAX_META_ROWS) throw new Error();
        const storedDays = (days.data as { data_date: string; is_incomplete: boolean; query_limited: boolean }[])
            .flatMap((day): PositionHistoryDay[] => ISO_DATE.test(day.data_date) ? [{
                date: day.data_date,
                isIncomplete: day.is_incomplete,
                queryLimited: day.query_limited,
            }] : []);
        const windows = positionTrackingWindows(storedDays, today, input.range);
        if (!windows) return { ok: true, report: { state: 'no_history' } };

        const result = await loadTrackedKeywordGsc({
            organizationId, clientId, keywords: references,
            current: windows.current, compare: windows.prior,
            client: db, finalizedOnly: true,
        });
        if (!result.enabled || !result.ok) throw new Error();
        if (!result.connected) return { ok: true, report: { state: 'disconnected' } };
        return { ok: true, report: { state: 'ready', model: positionTrackingModel(result.rows, windows) } };
    } catch {
        return { ok: false, status: 500, error: 'Could not load the position tracking report.' };
    }
}
