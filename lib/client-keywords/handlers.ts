import { z } from 'zod';
import { applyKeywordAdds, type KeywordTrackingStore } from '../keyword-tracking/store';
import { MAX_SEED_KEYWORDS, normalizeSeedKeywords } from '../topical-map/seed-keywords';
import { CLIENT_KEYWORD_SOURCES, KEYWORD_INTENTS, normalizeClientKeyword, semrushCsv } from './keywords';
import type { ClientKeywordScope, ClientKeywordStore } from './store';

type Access = ({ ok: true; userId: string } & ClientKeywordScope) | { ok: false; status: number; error: string };
type RouteContext = { params: Promise<{ id: string }> };

const HEADERS = { 'Cache-Control': 'no-store' };
const keywordId = z.uuid().transform(id => id.toLowerCase());
const textField = (max: number) => z.string().refine(value => (
    value.length > 0 && [...value].length <= max && !value.includes('\0')
));
const optionalLabel = z.string().trim().pipe(textField(160)).nullable();
const fields = z.strictObject({
    keyword: z.string().transform(normalizeClientKeyword).pipe(textField(500)),
    intent: z.enum(KEYWORD_INTENTS).nullable(),
    service: optionalLabel,
    location: optionalLabel,
    priority: z.number().int().min(1).max(5).nullable(),
    source: z.enum(CLIENT_KEYWORD_SOURCES),
});
const addSchema = fields.partial().required({ keyword: true });
const patchSchema = fields.partial().extend({ id: keywordId, active: z.boolean().optional() });
const seedList = z.array(z.string().max(80)).max(MAX_SEED_KEYWORDS).transform(normalizeSeedKeywords);
const seedsSchema = z.strictObject({ action: z.literal('save-seeds'), previous: seedList, selected: seedList });
const promoteSchema = z.strictObject({ ids: z.array(keywordId).min(1).max(100).transform(ids => [...new Set(ids)]) });

function json(data: unknown, status = 200) {
    return Response.json(data, { status, headers: HEADERS });
}

function isUniqueViolation(error: unknown) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

export function createClientKeywordHandlers(deps: {
    enabledForClient: (clientId: string) => boolean;
    authorize: (clientId: string) => Promise<Access>;
    stores: () => Promise<{ keywords: ClientKeywordStore; tracking: KeywordTrackingStore }>;
}) {
    async function authorized(
        { params }: RouteContext,
        run: (scope: Extract<Access, { ok: true }>, stores: Awaited<ReturnType<typeof deps.stores>>) => Promise<Response>,
    ) {
        const { id } = await params;
        if (!deps.enabledForClient(id)) return new Response(null, { status: 404, headers: HEADERS });
        try {
            const access = await deps.authorize(id);
            if (!access.ok) return json({ error: access.error }, access.status);
            return await run(access, await deps.stores());
        } catch (error) {
            if (isUniqueViolation(error)) return json({ error: 'That keyword already exists.' }, 409);
            return json({ error: 'Unable to complete the keyword request.' }, 500);
        }
    }

    return {
        GET(_request: Request, context: RouteContext) {
            return authorized(context, async (scope, { keywords }) => json({ keywords: await keywords.list(scope) }));
        },
        POST(request: Request, context: RouteContext) {
            return authorized(context, async (scope, { keywords }) => {
                const result = addSchema.safeParse(await request.json().catch(() => null));
                if (!result.success) return json({ error: 'Enter a valid keyword and keyword details.' }, 400);
                const { keyword, intent = null, service = null, location = null, priority = null, source = 'manual' } = result.data;
                return json({ keyword: await keywords.add(scope, { keyword, intent, service, location, priority, source }, scope.userId) });
            });
        },
        PATCH(request: Request, context: RouteContext) {
            return authorized(context, async (scope, { keywords }) => {
                const body: unknown = await request.json().catch(() => null);
                const seeds = seedsSchema.safeParse(body);
                if (seeds.success) {
                    const { previous, selected } = seeds.data;
                    return json({ keywords: await keywords.saveSeeds(scope, previous, selected, scope.userId) });
                }
                const result = patchSchema.safeParse(body);
                if (!result.success) return json({ error: 'Enter valid keyword changes.' }, 400);
                const { id, ...changes } = result.data;
                if (Object.keys(changes).length === 0) return json({ error: 'Enter valid keyword changes.' }, 400);
                const keyword = await keywords.update(scope, id, changes);
                return keyword ? json({ keyword }) : json({ error: 'Keyword not found.' }, 404);
            });
        },
        PROMOTE(request: Request, context: RouteContext) {
            return authorized(context, async (scope, { keywords, tracking }) => {
                const result = promoteSchema.safeParse(await request.json().catch(() => null));
                if (!result.success) return json({ error: 'Select up to 100 keywords to track.' }, 400);
                const selected = await keywords.list(scope, result.data.ids);
                if (selected.length !== result.data.ids.length) return json({ error: 'One or more keywords are no longer available.' }, 404);

                const input = { scope, entries: selected.map(row => row.keyword), source: 'research' as const };
                try {
                    return json(await applyKeywordAdds(tracking, input));
                } catch (error) {
                    if (!isUniqueViolation(error)) throw error;
                    // Replan if another promotion inserted the same keyword.
                    return json(await applyKeywordAdds(tracking, input));
                }
            });
        },
        EXPORT(request: Request, context: RouteContext) {
            return authorized(context, async (scope, { keywords }) => {
                if (new URL(request.url).searchParams.get('format') !== 'semrush') {
                    return json({ error: 'Unsupported keyword export format.' }, 400);
                }
                return new Response(semrushCsv(await keywords.list(scope)), {
                    headers: {
                        ...HEADERS,
                        'Content-Type': 'text/csv; charset=utf-8',
                        'Content-Disposition': 'attachment; filename="semrush-keywords.csv"',
                    },
                });
            });
        },
    };
}
