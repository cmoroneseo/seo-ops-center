import type { MetadataRoute } from 'next';
import { canonicalSiteUrl } from '@/lib/landing/site-url';

const indexablePages = ['/', '/tools/roi-calculator', '/vs/general-pm-comparison'];

export default function sitemap(): MetadataRoute.Sitemap {
    return indexablePages.map(path => ({ url: canonicalSiteUrl(path) }));
}
