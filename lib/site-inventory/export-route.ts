import type { requireClientOrgMember } from '../security/tenant-authz';
import type { createAdminClient } from '../supabase/admin';
import type { getSiteInventory, getSiteInventoryExportLinks } from '../supabase/site-inventory';
import { buildReportCsv, csvReports, internalLinksCsvChunks, type CsvReportId } from './csv';

interface SiteInventoryExportDependencies {
    authorize: typeof requireClientOrgMember;
    createAdmin: typeof createAdminClient;
    getInventory: typeof getSiteInventory;
    getLinks: typeof getSiteInventoryExportLinks;
}

function isReportId(report: string | null): report is CsvReportId {
    return report !== null && Object.hasOwn(csvReports, report);
}

export function createSiteInventoryExportHandler(dependencies: SiteInventoryExportDependencies) {
    return async function GET(request: Request) {
        const { searchParams } = new URL(request.url);
        const auth = await dependencies.authorize(searchParams.get('clientId'));
        if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });

        const report = searchParams.get('report');
        if (!isReportId(report)) return Response.json({ error: 'Invalid report' }, { status: 400 });

        try {
            const admin = dependencies.createAdmin();
            const { organizationId, clientId } = auth;
            const { latestCompletedRun: run, pages } = await dependencies.getInventory(admin, organizationId, clientId, { forExport: true });
            if (!run) return Response.json({ error: 'Run a crawl first' }, { status: 404 });

            let body: BodyInit;
            if (report === 'internal-links') {
                const { links, capped } = await dependencies.getLinks(admin, organizationId, clientId, run.id);
                const chunks = internalLinksCsvChunks(pages, links, capped);
                const encoder = new TextEncoder();
                body = new ReadableStream({
                    pull(controller) {
                        const chunk = chunks.next();
                        if (chunk.done) controller.close();
                        else controller.enqueue(encoder.encode(chunk.value));
                    },
                    cancel() { chunks.return(); },
                });
            } else {
                body = buildReportCsv(report, pages);
            }
            const domain = run.configuredHost.toLowerCase().replace(/[^a-z0-9.-]/g, '').replace(/^[.-]+|[.-]+$/g, '') || 'site';
            const date = new Date(run.completedAt ?? run.updatedAt).toISOString().slice(0, 10);
            return new Response(body, {
                headers: {
                    'Content-Type': 'text/csv; charset=utf-8',
                    'Content-Disposition': `attachment; filename="${domain}-${report}-${date}.csv"`,
                    'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff',
                },
            });
        } catch {
            console.error('[site-inventory] CSV export failed');
            return Response.json({ error: 'Unable to export site inventory' }, { status: 500 });
        }
    };
}
