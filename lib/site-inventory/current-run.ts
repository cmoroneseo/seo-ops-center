import type { SupabaseClient } from '@supabase/supabase-js';

export const SHRINK_GUARD_RATIO = 0.5;
export const SHRINK_GUARD_MIN_PAGES = 10;

type CrawlSize = { configured_host: unknown; processed_count: unknown };

export function pickCurrentCompletedRun<T extends CrawlSize>(
    completedNewestFirst: T[],
): { current?: T; newest?: T; keptEarlier: boolean } {
    const newest = completedNewestFirst[0];
    let current: T | undefined;
    for (let index = completedNewestFirst.length - 1; index >= 0; index--) {
        const run = completedNewestFirst[index];
        if (current && run.configured_host === current.configured_host) {
            const keptPages = Number(current.processed_count);
            if (keptPages >= SHRINK_GUARD_MIN_PAGES && Number(run.processed_count) < keptPages * SHRINK_GUARD_RATIO) {
                continue;
            }
        }
        current = run;
    }
    return { current, newest, keptEarlier: newest !== undefined && current !== newest };
}

type CompletedRunRow = Record<string, unknown> & CrawlSize & {
    id: string;
    seed_url: string;
    completed_at: string | null;
    updated_at: string;
};

export async function readCurrentCompletedRun(admin: SupabaseClient, organizationId: string, clientId: string) {
    const { data, error } = await admin.from('site_crawl_runs').select('*')
        .eq('organization_id', organizationId).eq('client_id', clientId).eq('status', 'completed')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(20);
    if (error) throw error;
    return pickCurrentCompletedRun<CompletedRunRow>(data ?? []);
}
