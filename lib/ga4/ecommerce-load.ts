import type { SearchQuery, SearchReportingAdmin } from '@/lib/search-reporting/load';
import { channelKeys, isEarnedChannel, type DailySale, type ItemSale, type LandingSale } from './ecommerce';
import { revenueSummary, revenueWindow } from './ecommerce-report';

type Scope = { organizationId: string; clientId: string };
type Snapshot<T> = T & { sync_id: string };

async function readRows<T>(query: () => SearchQuery) {
    const rows: T[] = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await query().range(from, from + 999);
        if (error) throw error;
        if (!data) throw new Error('GA4 ecommerce unavailable');
        rows.push(...data as T[]);
        if (data.length < 1000) return rows;
    }
}

/** Scope to the currently connected property even if a client changed GA4 accounts. */
export async function loadRevenue(db: SearchReportingAdmin, scope: Scope, now: Date) {
    const { organizationId, clientId } = scope;
    const integration = await db.from('client_integrations').select('property_id:credentials->>property_id')
        .eq('organization_id', organizationId).eq('client_id', clientId).eq('service', 'ga4').maybeSingle();
    if (integration.error) throw integration.error;
    const property = (integration.data as { property_id?: string } | null)?.property_id;
    if (!property) return null;
    const window = revenueWindow(now);
    const facts = (table: string, columns: string, start: string) => db.from(table).select(columns)
        .eq('organization_id', organizationId).eq('client_id', clientId).eq('property', property)
        .gte('day', start).lte('day', window.end).order('client_id').order('day');
    const daily = await readRows<Snapshot<DailySale>>(() =>
        facts('ga4_ecommerce_daily', 'day,channel_group,purchases,purchase_revenue,sync_id', window.since)
            .in('channel_group', channelKeys).order('channel_group'));
    const summary = revenueSummary(daily, window);
    if (!summary) return null;

    // Ignore incomplete detail batches until the matching daily snapshot is published.
    const generations = new Map(daily.filter(row => isEarnedChannel(row.channel_group)).map(row => [row.day, row.sync_id]));
    const published = (row: Snapshot<{ day: string }>) => generations.get(row.day) === row.sync_id;
    return {
        summary,
        async items() {
            const rows = await readRows<Snapshot<ItemSale>>(() =>
                facts('ga4_ecommerce_items_daily', 'day,channel_group,item_name,items_purchased,item_revenue,sync_id', window.start)
                    .in('channel_group', channelKeys).order('channel_group').order('item_name'));
            return rows.filter(published);
        },
        async pages(norms?: string[]) {
            const rows = await readRows<Snapshot<LandingSale>>(() => {
                const query = facts('ga4_ecommerce_landing_daily', 'day,landing_page_norm,ecommerce_purchases,purchase_revenue,sync_id',
                    norms ? window.since : window.start).order('landing_page_norm');
                return norms ? query.in('landing_page_norm', norms) : query;
            });
            return rows.filter(published);
        },
    };
}
