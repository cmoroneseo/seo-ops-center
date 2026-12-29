import { createAdminClient } from '@/lib/supabase/admin';
import { ptToday } from '@/lib/sync/months';
import { readGrainedFacts } from './fact-read';
import type { SearchReportingAdmin } from './load';
import { checkNewPageHistory, detectNewPages, type NewPageDay, type NewPageFact, type NewPagesResult } from './new-pages';
import { isIsoDay } from './tracked-pages';
import { loadClientDomainScope, readHistoryDays, readPages } from './tracked-pages-load';

function rowToDay(row: Record<string, unknown>): NewPageDay {
    if (typeof row.id !== 'string' || !row.id || typeof row.data_date !== 'string' || !isIsoDay(row.data_date)) {
        throw new Error('Invalid Search Console day');
    }
    return { id: row.id, date: row.data_date, isIncomplete: row.is_incomplete === true, pageLimited: row.page_limited === true };
}

function count(value: unknown): number {
    const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new Error('Invalid Search Console count');
    return n;
}

function rowToFact(row: Record<string, unknown>): NewPageFact {
    if (typeof row.day_id !== 'string' || !row.day_id) throw new Error('Missing Search Console day');
    return {
        dayId: row.day_id, page: typeof row.page === 'string' ? row.page : null,
        clicks: count(row.clicks), impressions: count(row.impressions),
    };
}

export async function loadNewPages(
    input: { organizationId: string; clientId: string; now: Date },
    admin: SearchReportingAdmin = createAdminClient() as unknown as SearchReportingAdmin,
): Promise<NewPagesResult> {
    const { domain, property, status } = await loadClientDomainScope(admin, input.organizationId, input.clientId);
    if (status !== 'active') return { status: 'skipped', reason: 'inactive_client' };
    if (!property) return { status: 'unavailable', reason: 'no_property' };
    if (!domain) return { status: 'unavailable', reason: 'no_domain' };

    // An older impression anywhere in stored history rules out a returning page.
    const days = (await readHistoryDays(admin, input, property)).map(rowToDay);
    const today = ptToday(input.now);
    const history = checkNewPageHistory(days, today);
    if (history.status !== 'ok') return history;

    const [facts, tracked] = await Promise.all([
        readGrainedFacts(admin, {
            dayIds: days.filter(day => !day.isIncomplete).map(day => day.id),
            grains: ['page'], columns: 'day_id,page,clicks,impressions',
        }),
        readPages(() => admin.from('client_tracked_pages')
            .select('page_key').eq('client_id', input.clientId).order('page_key')),
    ]);
    if (facts.failedGrains.length) return { status: 'unavailable', reason: 'read_failed' };
    if (!facts.rows.length) return { status: 'unavailable', reason: 'no_history' };
    return detectNewPages({
        domain, today, days, facts: facts.rows.map(rowToFact),
        trackedKeys: tracked.flatMap(row => typeof row.page_key === 'string' ? [row.page_key] : []),
    });
}
