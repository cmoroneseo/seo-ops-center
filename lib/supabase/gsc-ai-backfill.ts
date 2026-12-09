import { createGscAiRangeFetcher, GSC_AI_START_DATE, type GscAiRange } from '@/lib/gsc/ai-scope';
import { syncGscAiRange } from '@/lib/gsc/ai-sync';
import { isGscQuotaError } from '@/lib/gsc/backfill';
import { V2_REQUEST_GAP_MS } from '@/lib/gsc/background';
import { dateOffset, finalHistoryDate, historyDates } from '@/lib/gsc/history';
import { monthBounds } from '@/lib/sync/months';
import { getGoogleAccessToken } from '@/lib/sync/token';
import { createAdminClient } from './admin';
import { connectedGscProperties, gscAiDayWriter, loadGscAiSnapshotDates, type GscAiProperty } from './gsc-ai';

/** Reserve time for both grains and up to 31 day replacements before starting a month. */
export const GSC_AI_BACKFILL_MIN_MONTH_MS = 20_000;

const defaultDeps = { createAdminClient, getGoogleAccessToken, fetch };

interface PropertyWork {
    scope: GscAiProperty;
    monthsLeft: number;
    failed: boolean;
    fetchRange?: ReturnType<typeof createGscAiRangeFetcher>;
}

export async function runGscAiBackfill(
    { budgetMs, now }: { budgetMs: number; now: Date },
    deps: typeof defaultDeps = defaultDeps,
) {
    const deadline = Date.now() + budgetMs;
    const signal = AbortSignal.timeout(budgetMs);
    const admin = deps.createAdminClient();
    const connected = await connectedGscProperties(admin, signal);
    if (!connected) throw new Error('Could not list AI Search properties');
    const scopes: GscAiProperty[] = connected.flatMap(row => typeof row.property === 'string' && row.property ? [{
        organizationId: row.organization_id, clientId: row.client_id, property: row.property,
    }] : []);
    const summary = {
        properties: scopes.length, filled: 0, remaining: scopes.length,
        daysWritten: 0, rowsWritten: 0, quotaPaused: false, failed: 0,
    };
    const window = { start: GSC_AI_START_DATE, end: finalHistoryDate(now) };
    if (window.end < window.start) return { ...summary, filled: summary.properties, remaining: 0 };

    const months: string[][] = [];
    for (let start = window.start; start <= window.end;) {
        const end = monthBounds(start.slice(0, 7)).end;
        const through = end < window.end ? end : window.end;
        months.push(historyDates(start, through));
        start = dateOffset(through, 1);
    }

    const batches: { work: PropertyWork; range: GscAiRange }[] = [];
    for (const scope of scopes) {
        if (signal.aborted) break;
        try {
            const covered = await loadGscAiSnapshotDates(admin, scope, window, signal);
            const work: PropertyWork = { scope, monthsLeft: 0, failed: false };
            for (const dates of months) {
                const missing = dates.filter(date => !covered.has(date));
                if (!missing.length) continue;
                work.monthsLeft++;
                batches.push({ work, range: { start: missing[0], end: missing[missing.length - 1] } });
            }
            if (!work.monthsLeft) summary.filled++;
        } catch {
            if (signal.aborted) break;
            summary.failed++;
        }
    }

    const canStartMonth = () => !signal.aborted && deadline - Date.now() >= GSC_AI_BACKFILL_MIN_MONTH_MS;
    // Token acquisition uses the shared credential helper, which has its own HTTP timeout.
    const expired = new Promise<null>(resolve => signal.addEventListener('abort', () => resolve(null), { once: true }));
    batches.sort((a, b) => a.range.start.localeCompare(b.range.start));
    for (const { work, range } of batches) {
        if (!canStartMonth()) break;
        if (work.failed) continue;
        try {
            if (!work.fetchRange) {
                const auth = await Promise.race([deps.getGoogleAccessToken(work.scope.clientId, 'gsc'), expired]);
                if (signal.aborted) break;
                if (!auth || auth.creds.site_url !== work.scope.property) throw new Error('GSC property unavailable');
                work.fetchRange = createGscAiRangeFetcher(work.scope.property, auth.token, {
                    fetch: deps.fetch, signal, minIntervalMs: V2_REQUEST_GAP_MS,
                });
            }
            if (!canStartMonth()) break;
            const writeDay = gscAiDayWriter(admin, work.scope, signal);
            await syncGscAiRange(range, work.fetchRange, async day => {
                if (await writeDay(day)) {
                    summary.daysWritten++;
                    summary.rowsWritten += day.facts.length;
                }
            }, signal);
            work.monthsLeft--;
            if (!work.monthsLeft) summary.filled++;
        } catch (error) {
            if (isGscQuotaError(error)) {
                summary.quotaPaused = true;
                break;
            }
            if (signal.aborted) break;
            work.failed = true;
            summary.failed++;
        }
    }
    summary.remaining -= summary.filled;
    return summary;
}
