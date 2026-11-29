import type { MetadataRoute } from 'next';
import { canonicalSiteUrl } from '@/lib/landing/site-url';

export default function robots(): MetadataRoute.Robots {
    return {
        rules: {
            userAgent: '*',
            allow: '/',
            disallow: [
                '/api/',
                '/agency',
                '/approvals',
                '/change-log-example',
                '/client-portal',
                '/client-report-preview',
                '/dashboard',
                '/deliverables',
                '/planner',
                '/reports',
                '/search-insights-preview',
                '/settings',
                '/tasks',
                '/timesheets',
                '/training',
                '/workspace',
                '/portal',
                '/review',
                '/r/',
                '/ir/',
                '/events',
                '/roadmap',
                '/auth',
                '/login',
                '/setup-organization',
                '/dev',
            ],
        },
        sitemap: canonicalSiteUrl('/sitemap.xml'),
    };
}
