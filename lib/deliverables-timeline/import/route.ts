import { bearerToken, isBotKeyToken } from '@/lib/bots/scope';
import { requireOrganizationAdmin } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { z } from 'zod';
import { deliverablesTimelineImportEnabled } from '../flags';
import { parseOverview, parseTracker } from './csv';
import { applyRequested, runImport, type ImportMode } from './run';
import { readOrganizationImportData, rpcImportWriter } from './store';

const bodySchema = z.object({
    organizationId: z.uuid(),
    trackerCsv: z.string().min(1).max(2_000_000),
    overviewCsv: z.string().min(1).max(2_000_000),
    dryRun: z.unknown().optional(),
    apply: z.unknown().optional(),
});
type ImportRequest = z.infer<typeof bodySchema>;

interface Dependencies {
    enabled: () => boolean;
    authorize: typeof requireOrganizationAdmin;
    run: (body: ImportRequest, actorId: string, mode: ImportMode) => ReturnType<typeof runImport>;
}

const defaults: Dependencies = {
    enabled: deliverablesTimelineImportEnabled,
    authorize: requireOrganizationAdmin,
    async run(body, actorId, mode) {
        const admin = createAdminClient();
        const data = await readOrganizationImportData(admin, body.organizationId);
        return runImport({ ...data, ...body, mode,
            writer: applyRequested(mode) ? rpcImportWriter(admin, body.organizationId, actorId) : undefined,
        });
    },
};

export function createDeliverablesImportPost({ enabled, authorize, run }: Dependencies = defaults) {
    return async (request: Request) => {
        const headers = { 'Cache-Control': 'no-store' };
        if (!enabled()) return Response.json({ error: 'Not found' }, { status: 404, headers });
        if (isBotKeyToken(bearerToken(request.headers.get('authorization')))) {
            return Response.json({ error: 'Forbidden' }, { status: 403, headers });
        }
        const input = bodySchema.safeParse(await request.json().catch(() => null));
        if (!input.success) return Response.json({ error: 'Provide organizationId, trackerCsv and overviewCsv' }, { status: 400, headers });

        try {
            const auth = await authorize(input.data.organizationId);
            if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status, headers });
            try {
                if (!parseTracker(input.data.trackerCsv).length) throw new Error('Deliverables Tracker CSV has no data rows');
                parseOverview(input.data.overviewCsv);
            } catch (error) {
                return Response.json({ error: error instanceof Error ? error.message : 'Invalid CSV' }, { status: 400, headers });
            }
            const apply = applyRequested(input.data);
            const report = await run({ ...input.data, organizationId: auth.organizationId }, auth.userId, { dryRun: !apply, apply });
            const blocked = apply && report.clients.some(client => client.flags.includes('PILOT_IMPORT_BLOCKED'));
            return Response.json(report, { headers, status: blocked ? 422 : 200 });
        } catch {
            return Response.json({ error: 'Deliverables import failed' }, { status: 500, headers });
        }
    };
}
