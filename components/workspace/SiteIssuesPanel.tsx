import { checkSitePages } from '@/lib/site-inventory/page-checks';
import type { SitePageObservation } from '@/lib/types';

export { SitePageDetailsExtra } from './SitePageDetailsExtra';

export function SiteIssuesPanel({ pages }: { pages: SitePageObservation[] }) {
    const { summary } = checkSitePages(pages);

    return <section className="min-w-0 rounded-2xl border border-border bg-card p-4 xl:col-span-2" aria-labelledby="site-issues-heading">
        <h3 id="site-issues-heading" className="text-lg font-semibold">Issues found</h3>
        <ul className="mt-2 divide-y divide-border text-sm">
            {summary.map(check => {
                const count = check.affectedPages.length;
                const unavailable = check.id === 'broken_links'
                    ? 'Some destinations may be outside this crawl’s coverage.'
                    : 'This check needs a page with applicable crawl evidence. Run a new crawl to collect current evidence.';
                return <li key={check.id} className="py-3">
                    {count > 0 ? <details>
                        <summary className="cursor-pointer break-words font-medium">
                            {check.title} · {count} {count === 1 ? 'page' : 'pages'} · {check.severity === 'fix' ? 'Fix' : 'Review'}
                        </summary>
                        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                            {check.affectedPages.slice(0, 20).map(({ url, details }, index) => <li key={`${url}-${index}`} className="break-all">
                                {url}
                                {details && <p className="mt-1 text-muted-foreground">
                                    {check.id === 'duplicate_title' && 'Also found on '}
                                    {details.slice(0, 20).join(check.id === 'redirect_chain' ? ' → ' : ', ')}
                                    {details.length > 20 && ` and ${details.length - 20} more`}
                                </p>}
                            </li>)}
                            {count > 20 && <li>and {count - 20} more</li>}
                        </ul>
                    </details> : <p className="font-medium">
                        {check.title} · <span className="text-muted-foreground">{check.status === 'not_checked' ? 'Not checked' : 'No problems found'}</span>
                    </p>}
                    <p className="mt-1 text-xs text-muted-foreground">{check.helperText}</p>
                    {check.status === 'not_checked' ? <p className="mt-1 text-xs text-muted-foreground">{unavailable}</p>
                        : check.unchecked > 0 && <p className="mt-1 text-xs text-muted-foreground">
                            {check.unchecked} {check.unchecked === 1 ? 'page' : 'pages'} not checked.
                        </p>}
                </li>;
            })}
        </ul>
        <p className="border-t border-border pt-3 text-xs text-muted-foreground">
            This is a basic HTML crawler. It reads the page source and does not run JavaScript, so content added by scripts may not appear here.
        </p>
    </section>;
}
