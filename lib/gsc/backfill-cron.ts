import { NextResponse } from 'next/server';
import { backfillWorkRemains } from './backfill';
import { backfillClientSummary, continueBackfill, runBackfillBatch } from './backfill-session';
import { repairPendingEmptyDays } from '@/lib/supabase/gsc-background';
import { gscAiBackfillEnabled, gscHistoryV2BackfillEnabled } from './flags';
import { cronAuthorized } from '@/lib/security/cron-auth';
import { GSC_AI_BACKFILL_MIN_MONTH_MS, runGscAiBackfill } from '@/lib/supabase/gsc-ai-backfill';
import {
    closeStaleGscBackfillLocks, enqueueConnectedGscJobs, finishGscBackfillLock,
    firstConnectedGscOrganizationId, gscBackfillLockIsHeld, listGscV2BackfillProgress, openGscBackfillLock,
} from '@/lib/supabase/gsc-background';

const AI_MAX_BUDGET_MS = 200_000;
const CRON_MARGIN_MS = 20_000;
const defaultDeps = {
    env: process.env, cronAuthorized, runGscAiBackfill, closeStaleGscBackfillLocks, enqueueConnectedGscJobs,
    finishGscBackfillLock, firstConnectedGscOrganizationId, gscBackfillLockIsHeld, listGscV2BackfillProgress,
    openGscBackfillLock, runBackfillBatch, continueBackfill,
};

export function createGscBackfillHandler(
    maxDuration: number,
    deps: typeof defaultDeps & { repairPendingEmptyDays?: typeof repairPendingEmptyDays } = { ...defaultDeps, repairPendingEmptyDays },
) {
    return async function GET(req: Request) {
        const started = Date.now();
        if (!deps.cronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

        async function runAi() {
            if (!gscAiBackfillEnabled(deps.env)) return { skipped: 'backfill_disabled' };
            const now = new Date();
            const remainingMs = maxDuration * 1_000 - CRON_MARGIN_MS - (now.getTime() - started);
            const budgetMs = Math.min(AI_MAX_BUDGET_MS, remainingMs);
            if (budgetMs < GSC_AI_BACKFILL_MIN_MONTH_MS) return { skipped: 'insufficient_time' };
            try {
                return await deps.runGscAiBackfill({ budgetMs, now });
            } catch {
                return { skipped: 'backfill_failed' };
            }
        }

        async function respond(body: Record<string, unknown>, status = 200) {
            return NextResponse.json({ ...body, ai: await runAi() }, { status });
        }

        if (deps.env.GSC_HISTORY_ENABLED !== 'true' || !gscHistoryV2BackfillEnabled(deps.env)) {
            return respond({ skipped: true, reason: 'backfill_disabled' });
        }

        try {
            await deps.closeStaleGscBackfillLocks();
            if (await deps.gscBackfillLockIsHeld()) return respond({ skipped: true, reason: 'already_running' });
            // Before enqueueing: enqueue wakes idle daily jobs, and those belong to the daily run.
            await deps.repairPendingEmptyDays?.(maxDuration * 1_000 - CRON_MARGIN_MS - (Date.now() - started));
            await deps.enqueueConnectedGscJobs();
            const queued = await deps.listGscV2BackfillProgress();
            if (!backfillWorkRemains(queued, Date.now())) {
                return respond({ skipped: true, reason: 'idle', clients: backfillClientSummary(queued) });
            }
            const organizationId = queued.find(row => row.daysDone < row.daysTotal)?.organizationId
                ?? await deps.firstConnectedGscOrganizationId();
            if (!organizationId) return respond({ skipped: true, reason: 'nothing_to_sync' });
            const runId = await deps.openGscBackfillLock(organizationId);
            try {
                const outcome = await deps.runBackfillBatch(0);
                const continued = await deps.continueBackfill(0, runId, outcome);
                return respond({
                    imported: outcome.result.imported,
                    failed: outcome.result.failed,
                    skipped: outcome.result.skipped,
                    quotaPaused: outcome.result.quotaPaused,
                    chain: 0,
                    continued,
                    clients: backfillClientSummary(outcome.progress),
                });
            } catch {
                await deps.finishGscBackfillLock(runId, 'failed');
                return respond({ error: 'Search performance backfill will retry on the next run.' }, 500);
            }
        } catch {
            return respond({ error: 'Search performance backfill will retry on the next run.' }, 500);
        }
    };
}
