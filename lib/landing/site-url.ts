export function canonicalSiteUrl(path: string): string {
    return new URL(path, process.env.NEXT_PUBLIC_SITE_URL || 'https://seo-ops-center.vercel.app').href;
}
