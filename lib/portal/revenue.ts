import type { SupabaseClient } from '@supabase/supabase-js';
import { isEarnedChannel } from '@/lib/ga4/ecommerce';
import { loadRevenue } from '@/lib/ga4/ecommerce-load';
import { topProducts } from '@/lib/ga4/ecommerce-report';
import { ga4HistoryEnabled } from '@/lib/ga4/flags';
import type { SearchReportingAdmin } from '@/lib/search-reporting/load';
import type { PortalClientScope } from './session';

export async function loadPortalRevenue(
    contact: PortalClientScope, db: SupabaseClient, env = process.env, now = new Date(),
) {
    try {
        if (!ga4HistoryEnabled(env, contact.organizationId)) return null;
        const report = await loadRevenue(db as unknown as SearchReportingAdmin, contact, now);
        if (!report) return null;

        const { start, end, kpis, deltas, channels, trend } = report.summary;
        const items = (await report.items()).filter(row => isEarnedChannel(row.channel_group));
        return { start, end, kpis, deltas, channels, trend, products: topProducts(items).slice(0, 10) };
    } catch {
        // Revenue is optional. Never expose storage errors or show a partial report.
        return null;
    }
}

export type PortalRevenue = NonNullable<Awaited<ReturnType<typeof loadPortalRevenue>>>;
