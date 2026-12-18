import { brandAccess } from '@/lib/dashboard/brand-guidance.server';
import { scanReviews } from '@/lib/dashboard/review-topics';
import { getGoogleAccessToken } from '@/lib/sync/token';

export async function POST(req: Request) {
    const url = new URL(req.url);
    if (req.headers.get('origin') !== url.origin) return new Response(null, {status:403});
    const auth = await brandAccess(url.searchParams.get('client'));
    if (!auth?.reviewPilot) return new Response(null, {status:404});
    try {
        const connection = await getGoogleAccessToken(auth.scope.client_id, 'gbp');
        const location = connection?.creds.location_name;
        if (!connection || typeof location !== 'string' || !location)
            return new Response(null, {status:422});
        const result = await scanReviews(location, connection.token);
        return Response.json(result, {headers:{'Cache-Control':'private, no-store'}});
    } catch {
        return new Response(null, {status:503});
    }
}
