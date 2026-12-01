import { hasHtmlEvidence, redirectPath } from '@/lib/site-inventory/page-checks';
import type { SitePageObservation } from '@/lib/types';

export function SitePageDetailsExtra({ page }: { page: SitePageObservation }) {
    const html = hasHtmlEvidence(page);
    const headingGroups = [{ label: 'H2', headings: page.h2s }, { label: 'H3', headings: page.h3s }];
    const brokenCount = page.brokenInternalLinkCount ?? 0;

    return <div className="mt-4 min-w-0 space-y-3 rounded-lg border border-border p-3 text-xs [overflow-wrap:anywhere]">
        <dl className="space-y-3">
            <div>
                <dt className="font-medium">Meta description</dt>
                <dd className="mt-1 text-muted-foreground">{html ? <>
                    {page.metaDescription || 'No description found'} · {page.metaDescriptionLength} characters
                </> : 'Not checked'}</dd>
            </div>
            <div>
                <dt className="font-medium">Canonical</dt>
                <dd className="mt-1 text-muted-foreground">{page.canonicalUrl || (html ? 'No canonical found' : 'Not checked')}</dd>
                <dd className="mt-1 text-muted-foreground">The canonical is the page address you tell search engines is the main one.</dd>
            </div>
            <div>
                <dt className="font-medium">Indexing instructions</dt>
                <dd className="mt-1 text-muted-foreground">Meta robots · {html ? page.robotsDirectives.join(', ') || 'None found' : 'Not checked'}</dd>
                <dd className="text-muted-foreground">X-Robots-Tag response header · {html && page.xRobotsDirectives
                    ? page.xRobotsDirectives.join(', ') || 'None found' : 'Not checked'}</dd>
                <dd className="mt-1 text-muted-foreground">Noindex asks search engines to leave the page out of search results.</dd>
            </div>
            <div>
                <dt className="font-medium">Images without alt text</dt>
                <dd className="mt-1 text-muted-foreground">{html && page.imagesMissingAlt !== undefined
                    ? `${page.imagesMissingAlt}${page.imageCount === undefined ? '' : ` of ${page.imageCount} images`}`
                    : 'Not checked'}</dd>
            </div>
        </dl>
        <details>
            <summary className="cursor-pointer font-medium">H2 and H3 headings</summary>
            {headingGroups.map(({ label, headings }) => <div key={label} className="mt-2 text-muted-foreground">
                <p className="font-medium">{label}</p>
                {html && headings?.length ? <ul className="mt-1 list-disc space-y-1 pl-4">
                    {headings.map((heading, index) => <li key={index}>{heading}</li>)}
                </ul> : <p>{html && headings ? 'None found' : 'Not checked'}</p>}
            </div>)}
        </details>
        <div>
            <p className="font-medium">Broken internal links{html && brokenCount > 0 ? ` (${brokenCount})` : ''}</p>
            {html && brokenCount > 0 && <ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
                {page.brokenInternalLinks?.map((link, index) => <li key={index}>
                    <p>{link.destinationUrl}</p>
                    <p>{link.statusCode === undefined ? 'Fetch failed' : `HTTP ${link.statusCode}`}
                        {link.anchorText && ` · ${link.anchorText}`}</p>
                </li>)}
                {brokenCount > 50 && <li>and {brokenCount - 50} more</li>}
            </ul>}
            <p className="mt-1 text-muted-foreground">
                {!html || (!brokenCount && !page.internalLinkCheckComplete) ? 'Not checked'
                    : !brokenCount ? 'No problems found' : null}
            </p>
            {html && !page.internalLinkCheckComplete && <p className="mt-1 text-muted-foreground">Some link destinations could not be checked.</p>}
        </div>
        <div>
            <p className="font-medium">Redirects</p>
            {page.redirectHops.length > 0 ? <>
                <p className="mt-1 text-muted-foreground">{page.redirectHops.length === 1 ? 'Redirects once' : 'Redirect chain'}</p>
                <ul className="mt-1 space-y-1 text-muted-foreground">
                    {redirectPath(page).map((url, index) => <li key={index}>{index > 0 && '→ '}{url}</li>)}
                </ul>
            </> : <p className="mt-1 text-muted-foreground">{page.statusCode === undefined ? 'Not checked' : 'No redirects observed'}</p>}
        </div>
    </div>;
}
