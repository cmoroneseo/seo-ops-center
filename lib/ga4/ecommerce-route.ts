import type { SearchReportingAdmin } from '@/lib/search-reporting/load';
import { loadClientDomainScope, readPages } from '@/lib/search-reporting/tracked-pages-load';
import { missingEcommerceSchema } from './ecommerce';
import { loadRevenue } from './ecommerce-load';
import { topPages, topProducts, type RevenueReport } from './ecommerce-report';

type Auth = { ok: true; clientId: string; organizationId: string; role: string } | { ok: false; status: number; error: string };

function json(body: unknown, status = 200) {
    return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export function createRevenueHandler(deps: {
    member: (id: string) => Promise<Auth>;
    enabled: (org: string) => boolean;
    db: () => SearchReportingAdmin;
    now: () => Date;
}) {
    return async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
        try {
            const auth = await deps.member((await params).id);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const { organizationId, clientId } = auth;
            if (!deps.enabled(organizationId)) return json({ available: false });
            const db = deps.db();
            const report = await loadRevenue(db, auth, deps.now());
            if (!report) return json({ available: false });
            const { summary } = report;
            if (new URL(request.url).searchParams.get('summary') === '1') {
                return json({ available: true, start: summary.start, end: summary.end, kpis: summary.kpis, deltas: summary.deltas });
            }
            const [items, pages, { domain }, tracked] = await Promise.all([
                report.items(), report.pages(), loadClientDomainScope(db, organizationId, clientId),
                readPages(() => db.from('client_tracked_pages').select('page_key').eq('client_id', clientId).order('page_key')),
            ]);
            const data: RevenueReport = {
                ...summary, products: topProducts(items),
                pages: topPages(pages, domain, new Set(tracked.map(row => String(row.page_key)))),
                canTrackPages: !!domain && !!auth.role && auth.role !== 'viewer',
            };
            return json({ available: true, ...data });
        } catch (error) {
            if (missingEcommerceSchema(error)) return json({ available: false });
            return json({ error: 'SEO revenue unavailable.' }, 503);
        }
    };
}
