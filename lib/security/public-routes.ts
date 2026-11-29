const sessionIndependentPaths = new Set(['/privacy', '/terms', '/robots.txt', '/sitemap.xml']);

export function isSessionIndependentPublicRoute(pathname: string): boolean {
    return sessionIndependentPaths.has(pathname);
}

export function isPublicRoute(pathname: string): boolean {
    return isSessionIndependentPublicRoute(pathname) ||
        pathname === '/' ||
        pathname === '/login' ||
        pathname === '/signup' ||
        pathname.startsWith('/tools') ||
        pathname.startsWith('/vs');
}
