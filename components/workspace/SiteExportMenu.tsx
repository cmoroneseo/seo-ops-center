import { csvReports } from '@/lib/site-inventory/csv';

export function SiteExportMenu({ clientId }: { clientId: string }) {
    return <details className="min-w-0 rounded-2xl border border-border bg-card p-4 xl:col-span-2">
        <summary className="cursor-pointer text-sm font-semibold">Download as CSV</summary>
        <p className="mt-2 text-xs text-muted-foreground">Exports the latest finished crawl. Items that weren&apos;t checked say Not checked.</p>
        <ul className="mt-3 flex flex-wrap gap-2 text-sm">
            {Object.entries(csvReports).map(([report, label]) => <li key={report}>
                <a className="inline-flex rounded-md border border-border px-3 py-2 hover:bg-muted focus-visible:outline-primary"
                    href={`/api/site-inventory/export?${new URLSearchParams({ clientId, report })}`} download>{label}</a>
            </li>)}
        </ul>
    </details>;
}
