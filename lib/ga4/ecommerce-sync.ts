import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkList } from '@/lib/search-reporting/fact-read';
import { channelKeys, earnedChannels, missingEcommerceSchema, type DailySale, type ItemSale, type LandingSale } from './ecommerce';
import type { Ga4Property } from './run';
import {
    ga4Date, ga4ReportBody, GA4_REPORT_ROW_LIMIT, indexGa4Report, normalizeGa4LandingPage,
    quotaPauseScope, readPropertyQuota, type Ga4QuotaPause,
} from './sync';

type Report = 'daily' | 'pages' | 'items';
type Post = (body: ReturnType<typeof request>) => Promise<{ status: number; body: unknown }>;
const channelDimension = 'sessionDefaultChannelGroup';

function request(report: Report, dates: string[], offset: number) {
    const dimensions = ['date', channelDimension];
    if (report === 'pages') dimensions.push('landingPagePlusQueryString');
    if (report === 'items') dimensions.push('itemName');
    return {
        ...ga4ReportBody({
            start: dates[0], end: dates[dates.length - 1], dimensions,
            metrics: report === 'items' ? ['itemsPurchased', 'itemRevenue'] : ['ecommercePurchases', 'purchaseRevenue'],
            dimensionFilter: { filter: { fieldName: channelDimension,
                inListFilter: { values: Object.values(earnedChannels), caseSensitive: true } } },
        }),
        currencyCode: 'USD',
        orderBys: dimensions.map(dimensionName => ({ dimension: { dimensionName } })),
        offset,
    };
}

export async function readEcommerce(dates: string[], post: Post) {
    const daily = new Map<string, DailySale>();
    const pages = new Map<string, LandingSale>();
    const items = new Map<string, ItemSale>();
    let pause: Ga4QuotaPause | null = null;
    for (const report of ['daily', 'pages', 'items'] as const) {
        // Skip both high-cardinality reports when there are no earned sales.
        if (report !== 'daily' && !daily.size) break;
        let offset = 0;
        while (true) {
            if (pause) return { pause, snapshot: null };
            const { status, body } = await post(request(report, dates, offset));
            if (status === 429) return { pause: 'project' as const, snapshot: null };
            if (status !== 200 || !body || typeof body !== 'object') throw new Error('GA4 ecommerce unavailable');
            pause = quotaPauseScope(readPropertyQuota(body));
            const { rows, rowCount } = body as { rows?: unknown; rowCount?: number };
            if (rows !== undefined && !Array.isArray(rows)) throw new Error('Malformed GA4 report');
            const indexed = indexGa4Report(body);
            // Keep only actual returned rows. Never attribute suppressed or pooled values.
            if (report === 'daily' && indexed.thresholded && !indexed.rows.length) return { pause, snapshot: null };
            for (const { dimensions, metrics } of indexed.rows) {
                const day = ga4Date(dimensions[0]);
                const channel = channelKeys.find(key => earnedChannels[key] === dimensions[1]);
                if (!day || !dates.includes(day) || !channel) continue;
                const [count, amount] = metrics;
                if (count == null || !Number.isSafeInteger(count) || count <= 0 || amount == null) continue;
                const revenue = Math.max(0, amount);
                const key = day + ':' + channel;
                if (report === 'daily') {
                    const row = daily.get(key) ?? { day, channel_group: channel, purchases: 0, purchase_revenue: 0 };
                    row.purchases += count;
                    row.purchase_revenue += revenue;
                    daily.set(key, row);
                    continue;
                }
                const name = dimensions[2]?.trim();
                if (!name || name === '(not set)' || name === '(other)' || name.includes('\0')) continue;
                if (report === 'items') {
                    if (name.length > 500) continue;
                    const itemKey = key + ':' + name;
                    const item = items.get(itemKey) ?? { day, channel_group: channel, item_name: name, items_purchased: 0, item_revenue: 0 };
                    item.items_purchased += count;
                    item.item_revenue += revenue;
                    items.set(itemKey, item);
                } else {
                    const path = normalizeGa4LandingPage(name);
                    if (!path?.startsWith('/') || !name.startsWith('/') || name.startsWith('//') || path.includes('\\')) continue;
                    const pageKey = day + ':' + path;
                    const page = pages.get(pageKey) ?? { day, landing_page_norm: path, ecommerce_purchases: 0, purchase_revenue: 0 };
                    page.ecommerce_purchases += count;
                    page.purchase_revenue += revenue;
                    pages.set(pageKey, page);
                }
            }
            const size = rows?.length ?? 0;
            offset += size;
            if (rowCount == null ? size < GA4_REPORT_ROW_LIMIT : offset >= rowCount) break;
            if (!size) throw new Error('Incomplete GA4 report');
        }
    }
    return { pause, snapshot: { daily: [...daily.values()], pages: [...pages.values()], items: [...items.values()] } };
}

async function mirrorLandingSales(db: SupabaseClient, job: Ga4Property, accepted: string[], pages: LandingSale[]) {
    const update = (ecommerce_purchases: number, purchase_revenue: number) =>
        db.from('ga4_landing_page_days').update({ ecommerce_purchases, purchase_revenue })
            .eq('organization_id', job.organizationId).eq('client_id', job.clientId);

    // Clear disappeared sales, including empty re-pulls. Freshly replaced rows are already zero.
    const reset = await update(0, 0).in('day', accepted).or('ecommerce_purchases.neq.0,purchase_revenue.neq.0');
    if (reset.error) throw reset.error;

    // Only existing organic rows get a copy. Shopping/AI-only paths stay in the snapshot.
    for (const batch of chunkList(pages.filter(page => accepted.includes(page.day)), 8)) {
        const results = await Promise.all(batch.map(page => update(page.ecommerce_purchases, page.purchase_revenue)
            .eq('day', page.day).eq('landing_page_norm', page.landing_page_norm)));
        const failed = results.find(result => result.error);
        if (failed) throw failed.error;
    }
}

export async function prepareEcommerce(db: SupabaseClient, job: Ga4Property, dates: string[], post: Post) {
    const existing = await db.from('ga4_ecommerce_daily').select('day')
        .eq('organization_id', job.organizationId).eq('client_id', job.clientId).in('day', dates).limit(1);
    if (existing.error) throw existing.error;
    const { snapshot, pause } = await readEcommerce(dates, post);
    return { snapshot, pause, needsWrite: !!(snapshot?.daily.length || existing.data?.length) };
}

export async function syncEcommerce(db: SupabaseClient, job: Ga4Property, dates: string[], fetchedAt: string, post: Post) {
    const { organizationId, clientId, property } = job;
    const { snapshot, pause, needsWrite } = await prepareEcommerce(db, job, dates, post);
    if (!snapshot) return pause ? 'retry' as const : null;
    if (!needsWrite) return pause;

    // A newer repair or manual re-pull may have overtaken these requests.
    const history = await db.from('ga4_history_days').select('day')
        .eq('organization_id', organizationId).eq('client_id', clientId).eq('property', property)
        .eq('fetched_at', fetchedAt).in('day', dates);
    if (history.error) throw history.error;
    const accepted = history.data.map(row => row.day as string);
    if (accepted.length) await publishEcommerce(db, job, accepted, snapshot, 'scheduled');
    return pause;
}

/** Only publish complete reports. A fresh generation prunes absent rows even for
 * empty re-pulls. Totals go last so details are ready when the report opens. */
export async function publishEcommerce(
    db: SupabaseClient, job: Ga4Property, accepted: string[],
    snapshot: NonNullable<Awaited<ReturnType<typeof readEcommerce>>['snapshot']>,
    source: 'scheduled' | 'manual',
) {
    const { organizationId, clientId, property } = job;
    const scope = { organization_id: organizationId, client_id: clientId, property, sync_id: crypto.randomUUID() };
    async function replace(table: string, keys: string, rows: (ItemSale | LandingSale | DailySale)[]) {
        for (const batch of chunkList(rows.filter(row => accepted.includes(row.day)), 500)) {
            const { error } = await db.from(table).upsert(batch.map(row => ({ ...scope, ...row })), {
                onConflict: 'client_id,day,' + keys,
            });
            if (error) throw error;
        }
        const { error } = await db.from(table).delete().eq('organization_id', organizationId)
            .eq('client_id', clientId).in('day', accepted).neq('sync_id', scope.sync_id);
        if (error) throw error;
    }
    await replace('ga4_ecommerce_landing_daily', 'landing_page_norm', snapshot.pages);
    await replace('ga4_ecommerce_items_daily', 'channel_group,item_name', snapshot.items);
    await replace('ga4_ecommerce_daily', 'channel_group', snapshot.daily);
    try {
        await mirrorLandingSales(db, job, accepted, snapshot.pages);
    } catch (error) {
        if (source === 'manual') throw error;
        if (!missingEcommerceSchema(error)) console.warn('GA4 landing page sales mirror unavailable');
    }
}
