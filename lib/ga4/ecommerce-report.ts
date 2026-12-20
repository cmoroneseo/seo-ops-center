import { normalizeTrackedUrl, pageKeyOnDomain } from '@/lib/search-reporting/tracked-pages';
import { ptToday } from '@/lib/sync/months';
import { addUtcDays, eachUtcDate } from './sync';
import { isEarnedChannel, type DailySale, type ItemSale, type LandingSale } from './ecommerce';

export function revenueWindow(now: Date) {
    const today = ptToday(now);
    return {
        since: addUtcDays(today, -90),
        priorStart: addUtcDays(today, -56), priorEnd: addUtcDays(today, -29),
        start: addUtcDays(today, -28), end: addUtcDays(today, -1),
    };
}

const breakdown = () => ({ organic_search: 0, organic_shopping: 0, ai_assistant: 0 });
const money = (amount: number) => Math.round(amount * 100) / 100;
function metrics(purchases: number, revenue: number) {
    return { purchases, revenue: money(revenue), aov: purchases ? money(revenue / purchases) : null };
}
function delta(current: number | null, prior: number | null) {
    return current == null || !prior ? null : Math.round(1000 * (current - prior) / prior) / 10;
}

export function revenueSummary(rows: DailySale[], window: ReturnType<typeof revenueWindow>) {
    const { since, priorStart, priorEnd, start, end } = window;
    const channels = breakdown();
    const daily = new Map(eachUtcDate(start, end).map(date => [date, { date, ...breakdown() }]));
    let purchases = 0, revenue = 0, priorPurchases = 0, priorRevenue = 0, eligible = false;
    for (const row of rows) {
        if (!isEarnedChannel(row.channel_group) || row.day < since || row.day > end) continue;
        const count = Number(row.purchases);
        const amount = Number(row.purchase_revenue);
        if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(amount) || amount < 0) continue;
        if (count > 0) eligible = true;
        const point = daily.get(row.day);
        if (point) {
            purchases += count;
            revenue += amount;
            channels[row.channel_group] += amount;
            point[row.channel_group] += amount;
        } else if (row.day >= priorStart && row.day <= priorEnd) {
            priorPurchases += count;
            priorRevenue += amount;
        }
    }
    if (!eligible) return null;
    const kpis = metrics(purchases, revenue);
    const prior = metrics(priorPurchases, priorRevenue);
    const deltas = {
        revenue: delta(kpis.revenue, prior.revenue),
        purchases: delta(kpis.purchases, prior.purchases),
        aov: delta(kpis.aov, prior.aov),
    };
    return { start, end, priorStart, priorEnd, kpis, deltas, channels, trend: [...daily.values()] };
}

export function topProducts(rows: ItemSale[]) {
    const products = new Map<string, { name: string; units: number; revenue: number }>();
    for (const row of rows) {
        if (!isEarnedChannel(row.channel_group)) continue;
        const name = row.item_name;
        const product = products.get(name) ?? { name, units: 0, revenue: 0 };
        product.units += Number(row.items_purchased);
        product.revenue += Number(row.item_revenue);
        products.set(name, product);
    }
    return [...products.values()].sort((a, b) => b.revenue - a.revenue || b.units - a.units || a.name.localeCompare(b.name))
        .slice(0, 25).map(product => ({ ...product, revenue: money(product.revenue) }));
}

export function topPages(rows: LandingSale[], domain: string | null, tracked: ReadonlySet<string>) {
    const pages = new Map<string, { pageKey: string; url: string | null; tracked: boolean; purchases: number; revenue: number }>();
    for (const row of rows) {
        const path = row.landing_page_norm;
        if (!path.startsWith('/') || path.startsWith('//')) continue;
        const url = domain ? 'https://' + domain + path : null;
        const key = url ? normalizeTrackedUrl(url) : path;
        if (!key || (domain && !pageKeyOnDomain(key, domain))) continue;
        const page = pages.get(key) ?? { pageKey: key, url, tracked: tracked.has(key), purchases: 0, revenue: 0 };
        page.purchases += Number(row.ecommerce_purchases);
        page.revenue += Number(row.purchase_revenue);
        pages.set(key, page);
    }
    return [...pages.values()].sort((a, b) => b.revenue - a.revenue || b.purchases - a.purchases || a.pageKey.localeCompare(b.pageKey))
        .slice(0, 25).map(page => ({ ...page, revenue: money(page.revenue) }));
}

export type RevenueSummary = NonNullable<ReturnType<typeof revenueSummary>>;
export interface RevenueReport extends RevenueSummary {
    products: ReturnType<typeof topProducts>;
    pages: ReturnType<typeof topPages>;
    canTrackPages: boolean;
}
