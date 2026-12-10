export function stationRouteFamily(pathname: string, method: string): 'user' | 'bot' | null {
    if (!['GET', 'POST', 'PATCH'].includes(method.toUpperCase())) return null;
    if (/^\/api\/clients\/[^/]+\/station$/.test(pathname)) return 'user';
    if (/^\/api\/bots\/clients\/[^/]+\/station$/.test(pathname)) return 'bot';
    return null;
}
