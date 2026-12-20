import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkList } from '@/lib/search-reporting/fact-read';
import { GoogleAuthError, type getGoogleAccessToken } from '@/lib/sync/token';
import { ga4ConnectionHealth } from './connection-health';
import { missingEcommerceSchema } from './ecommerce';
import { revenueWindow } from './ecommerce-report';
import { prepareEcommerce, publishEcommerce, type readEcommerce } from './ecommerce-sync';
import type { Ga4Property } from './run';
import { addUtcDays } from './sync';

type Auth = { ok: true; clientId: string; organizationId: string } | { ok: false; status: number; error: string };
type Post = Parameters<typeof readEcommerce>[1];
type Deps = {
    manager: (id: string) => Promise<Auth>;
    enabled: (org: string) => boolean;
    db: () => SupabaseClient;
    now: () => Date;
    getToken: typeof getGoogleAccessToken;
    postReport: (token: string, property: string, body: Parameters<Post>[0]) => ReturnType<Post>;
};

function json(body: unknown, status = 200) {
    return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function connection(db: SupabaseClient, organizationId: string, clientId: string) {
    const { data, error } = await db.from('client_integrations')
        .select('sync_status,error_message,property_id:credentials->>property_id,granted_scopes:credentials->granted_scopes')
        .eq('organization_id', organizationId).eq('client_id', clientId).eq('service', 'ga4').maybeSingle();
    if (error) throw error;
    if (data && ga4ConnectionHealth({
        syncStatus: data.sync_status, errorMessage: data.error_message, grantedScopes: data.granted_scopes,
    })) throw new GoogleAuthError('GA4 authorization required', 'reauth_required');
    return data?.sync_status === 'active' && typeof data.property_id === 'string' && /^properties\/[0-9]+$/.test(data.property_id)
        ? data.property_id : null;
}

// Observe both queue kinds without claiming, advancing or rescheduling history work.
// A job can also finish while a paginated report is being fetched.
async function overlapsSync(db: SupabaseClient, job: Ga4Property, started: Date) {
    const { data, error } = await db.from('ga4_sync_jobs').select('status,lease_until,updated_at')
        .eq('organization_id', job.organizationId).eq('client_id', job.clientId).eq('property', job.property);
    if (error) throw error;
    return data.some(row => (row.status === 'running' && Date.parse(row.lease_until) >= started.getTime())
        || Date.parse(row.updated_at) >= started.getTime());
}

const running = new Set<string>();
const busy = () => json({ error: 'A GA4 sync is in progress. Try again later.' }, 409);
const reconnect = () => json({ error: 'Reconnect GA4 and try again.' }, 409);

export function createEcommerceBackfillHandler(deps: Deps) {
    return async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
        let lockedClient: string | undefined;
        let completedChunks = 0;
        try {
            const auth = await deps.manager((await params).id);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const origin = request.headers.get('origin');
            if (origin && origin !== new URL(request.url).origin) return json({ error: 'Forbidden' }, 403);
            const { organizationId, clientId } = auth;
            if (!deps.enabled(organizationId)) return json({ error: 'GA4 history is disabled.' }, 503);
            if (running.has(clientId)) return busy();
            running.add(clientId);
            lockedClient = clientId;

            const db = deps.db();
            const started = deps.now();
            const property = await connection(db, organizationId, clientId);
            if (!property) return json({ error: 'Connect GA4 and select a property first.' }, 409);
            const job = { organizationId, clientId, property };
            if (await overlapsSync(db, job, started)) return busy();
            const google = await deps.getToken(clientId, 'ga4');
            if (!google?.token) return reconnect();
            const changed = () => json({ error: 'GA4 connection changed. Reload and try again.' }, 409);
            if (google.creds.property_id !== property) return changed();
            const post: Post = async body => {
                const result = await deps.postReport(google.token, property, body);
                if (result.status === 401 || result.status === 403) {
                    throw new GoogleAuthError('GA4 authorization rejected', 'reauth_required');
                }
                return result;
            };

            const { since: start, end } = revenueWindow(started);
            const dates = Array.from({ length: 90 }, (_, i) => addUtcDays(start, i));
            const chunks = chunkList(dates, 30);
            const totals = { dailyRows: 0, itemRows: 0, landingRows: 0, purchases: 0, revenue: 0 };
            for (const chunk of chunks) {
                const { snapshot, pause, needsWrite } = await prepareEcommerce(db, job, chunk, post);
                if (snapshot) {
                    if (needsWrite) {
                        if (await connection(db, organizationId, clientId) !== property) return changed();
                        if (await overlapsSync(db, job, started)) return busy();
                        // Manual reports cover every requested day, independent of history generations.
                        await publishEcommerce(db, job, chunk, snapshot, 'manual');
                    }
                    totals.dailyRows += snapshot.daily.length;
                    totals.itemRows += snapshot.items.length;
                    totals.landingRows += snapshot.pages.length;
                    for (const row of snapshot.daily) {
                        totals.purchases += row.purchases;
                        totals.revenue += row.purchase_revenue;
                    }
                    completedChunks++;
                }
                if (pause && completedChunks < chunks.length) {
                    return json({ error: 'GA4 quota paused. Try again later.', completedChunks }, 429);
                }
                if (!snapshot) return json({ error: 'GA4 withheld the ecommerce report.', completedChunks }, 502);
            }
            totals.revenue = Math.round(totals.revenue * 100) / 100;
            return json({ ok: true, days: dates.length, start, end, ...totals });
        } catch (error) {
            if (error instanceof GoogleAuthError && error.kind === 'reauth_required') return reconnect();
            if (missingEcommerceSchema(error)) return json({ error: 'SEO revenue storage is not available.' }, 503);
            return json({ error: 'GA4 ecommerce backfill failed. Try again later.', completedChunks }, 502);
        } finally {
            if (lockedClient) running.delete(lockedClient);
        }
    };
}
