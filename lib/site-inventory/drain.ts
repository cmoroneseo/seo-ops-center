/**
 * after() keeps a slice alive within its function's maxDuration. Chaining also
 * needs a reachable deployment URL. Preview Deployment Protection can block
 * the request, so the daily sweep and authenticated tab kick recover stale runs.
 * Pro with frequent cron, Vercel Queues, or Workflow can replace HTTP chaining.
 */
import { after } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { rowToSiteCrawlRun } from '@/lib/supabase/site-inventory';
import type { SiteCrawlRun } from '@/lib/types';
import { isSiteCrawlActive } from './run-status';
import { processSiteCrawlBatch } from './runner';

// The deadline is checked before starting a page. A ~10s fetch plus link writes
// fits within 60s, leaving a 10s handoff and a ~270s total under maxDuration 300s.
export const SITE_CRAWL_SLICE_MS = 200_000;
const MAX_TARGETS_PER_SLICE = 90;
const LEASE_RENEW_INTERVAL_MS = 20_000;

export type SiteCrawlDrainScope = { runId: string; orgId: string; clientId: string };
type DrainResult = {
    run: SiteCrawlRun;
    processed: number;
    stop: 'inactive' | 'already_running' | 'no_progress' | 'slice_limit';
    skipped?: 'already_running';
};

export async function drainSiteCrawlRun(
    admin: SupabaseClient,
    { runId, orgId, clientId, budgetMs }: SiteCrawlDrainScope & { budgetMs: number },
    { now = Date.now, processBatch = processSiteCrawlBatch } = {},
): Promise<DrainResult> {
    const deadline = now() + budgetMs;
    const { data, error } = await admin.from('site_crawl_runs').select('*').eq('id', runId)
        .eq('organization_id', orgId).eq('client_id', clientId).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Crawl run not found');
    let run = rowToSiteCrawlRun(data);
    let processed = 0;
    if (!isSiteCrawlActive(run.status)) return { run, processed, stop: 'inactive' };

    const token = crypto.randomUUID();
    const lease = async (renew: boolean) => {
        const { data, error } = await admin.rpc('claim_site_crawl_run_worker', {
            p_run_id: runId, p_token: token, p_renew: renew,
        });
        if (error) throw error;
        return data === true;
    };
    if (!await lease(false)) return { run, processed, stop: 'already_running', skipped: 'already_running' };

    let renewedAt = now();
    const checkpoint = async (force = false) => {
        const time = now();
        if (!force && time - renewedAt < LEASE_RENEW_INTERVAL_MS) return;
        if (!await lease(true)) throw new Error('Crawl worker lease expired');
        renewedAt = time;
    };
    try {
        // Finish the in-flight batch before yielding, so its target can be settled.
        while (now() < deadline && processed < MAX_TARGETS_PER_SLICE) {
            await checkpoint(true);
            const result = await processBatch(admin, { organizationId: orgId, clientId, runId, batchSize: 1, checkpoint });
            run = result.run;
            processed += result.processed;
            if (!isSiteCrawlActive(run.status)) return { run, processed, stop: 'inactive' };
            if (result.processed === 0) return { run, processed, stop: 'no_progress' };
        }
        return { run, processed, stop: 'slice_limit' };
    } finally {
        const { error } = await admin.rpc('release_site_crawl_run_worker', { p_run_id: runId, p_token: token });
        if (error) throw error;
    }
}

export function shouldChainSiteCrawl(result: DrainResult, depth: number) {
    // Allow for pages excluded after fetching, even when each slice only settles one target.
    return result.stop === 'slice_limit' && result.processed > 0 && depth + 1 < result.run.urlLimit * 2;
}

function resumeUrl(requestUrl: string) {
    const request = new URL(requestUrl);
    const host = process.env.VERCEL_ENV === 'preview'
        ? process.env.VERCEL_URL
        : process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
    if (host) return new URL('/api/cron/site-crawl-resume', `https://${host}`);
    // Never forward the cron bearer to a host supplied by the requesting client.
    if (process.env.NODE_ENV === 'development' && request.protocol === 'http:'
        && ['localhost', '127.0.0.1', '[::1]'].includes(request.hostname)
        && request.port === (process.env.PORT ?? '3000')) {
        return new URL('/api/cron/site-crawl-resume', request.origin);
    }
}

function safeLogText(text: string, limit: number, secret = process.env.CRON_SECRET) {
    return (secret ? text.split(secret).join('[redacted]') : text)
        .replace(/["']?\bauthorization["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|(?:bearer\s+)?[^\s,;]+)/gi, '[redacted]')
        .replace(/\bbearer\s+[^\s,;]+/gi, '[redacted]')
        .replace(/\?[^\s"'<>]*/g, '[redacted]')
        .replace(/\s+/g, ' ')
        .replace(/[\p{Cc}\p{Cf}]/gu, '')
        .trim()
        .slice(0, limit);
}

export function formatBackgroundSliceError(error: unknown) {
    return `[site-crawl] background slice failed ${safeLogText(error instanceof Error ? error.message : String(error), 300)}`;
}

export async function handoffSiteCrawlSlice(url: URL, secret: string) {
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${secret}` },
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) {
            const vercelError = safeLogText(response.headers.get('x-vercel-error') ?? '', 120, secret);
            let hint = '';
            try {
                hint = safeLogText(await response.text(), 120, secret);
            } catch {
                // The status and header are available even if the body cannot be read.
            }
            console.error(`[site-crawl] slice handoff rejected status=${response.status} vercelError=${vercelError} hint=${hint}`);
        }
    } catch (error) {
        const name = safeLogText(error instanceof Error ? error.name : 'Error', 80, secret);
        const message = safeLogText(error instanceof Error ? error.message : String(error), 200, secret);
        console.error(`[site-crawl] slice handoff failed ${name}: ${message}`);
    }
}

export async function runSiteCrawlSlice(admin: SupabaseClient, scope: SiteCrawlDrainScope, requestUrl: string, depth = 0) {
    const result = await drainSiteCrawlRun(admin, { ...scope, budgetMs: SITE_CRAWL_SLICE_MS });
    if (shouldChainSiteCrawl(result, depth)) {
        const url = resumeUrl(requestUrl);
        const secret = process.env.CRON_SECRET;
        if (url && secret) {
            url.searchParams.set('runId', scope.runId);
            url.searchParams.set('depth', String(depth + 1));
            after(() => handoffSiteCrawlSlice(url, secret));
        }
    }
    return result;
}

export function scheduleSiteCrawlSlice(admin: SupabaseClient, scope: SiteCrawlDrainScope, requestUrl: string, depth = 0) {
    after(async () => {
        try {
            await runSiteCrawlSlice(admin, scope, requestUrl, depth);
        } catch (error) {
            console.error(formatBackgroundSliceError(error));
        }
    });
}
