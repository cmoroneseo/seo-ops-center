import type { SupabaseClient } from '@supabase/supabase-js';

import { GSC_DAY_MAX_PAGES } from '@/lib/gsc/history';
import { HEAVY_DAY_CHUNK, readGrainedFacts } from '@/lib/search-reporting/fact-read';
import type { SearchReportingAdmin } from '@/lib/search-reporting/load';
import { ROLLING_DAYS, rollingSpan } from '@/lib/search-reporting/range';
import { joinSiteSearchTraffic, type SiteSearchJoinPayload } from '@/lib/site-inventory/search-join';
import { configuredSiteScope } from '@/lib/site-inventory/url';
import { ptToday } from '@/lib/sync/months';
import { loadRunLinks, rowsToSitePageObservations } from './site-inventory';

const MAX_FACT_PAGES_PER_WEEK = HEAVY_DAY_CHUNK * GSC_DAY_MAX_PAGES + 1;

export async function loadSiteInventorySearch(
    admin: SupabaseClient,
    organizationId: string,
    clientId: string,
    now = new Date(),
): Promise<SiteSearchJoinPayload> {
    const window = rollingSpan(ptToday(now));
    const [run, integration] = await Promise.all([
        admin.from('site_crawl_runs').select('id,seed_url,completed_at,updated_at')
            .eq('organization_id', organizationId).eq('client_id', clientId).eq('status', 'completed')
            .order('completed_at', { ascending: false, nullsFirst: false })
            .order('created_at', { ascending: false }).limit(1).maybeSingle(),
        admin.from('client_integrations').select('site_url:credentials->>site_url')
            .eq('organization_id', organizationId).eq('client_id', clientId).eq('service', 'gsc').maybeSingle(),
    ]);
    if (run.error || integration.error) throw new Error('Unable to read crawl or Search Console connection');
    const windowEnd = window.end;
    if (!run.data) return { status: 'no_crawl', windowEnd };
    const dates = { windowEnd, crawlDate: run.data.completed_at ?? run.data.updated_at };
    const property = integration.data?.site_url;
    if (typeof property !== 'string' || !property.trim()) return { status: 'not_connected', ...dates };

    const { data: days, error } = await admin.from('gsc_history_days').select('id,data_date')
        .eq('organization_id', organizationId).eq('client_id', clientId).eq('property', property).eq('search_type', 'web')
        .gte('data_date', window.start).lte('data_date', window.end).order('data_date').range(0, ROLLING_DAYS - 1);
    if (error) throw new Error('Unable to read Search Console history');
    if (!days?.length) return { status: 'no_data', ...dates };

    // Fact rows inherit tenant scope from the day IDs selected above.
    const { rows, failedGrains } = await readGrainedFacts(admin as unknown as SearchReportingAdmin, {
        dayIds: days.map(day => day.id),
        grains: ['page'],
        columns: 'page,clicks,impressions',
        maxPages: MAX_FACT_PAGES_PER_WEEK,
    });
    if (failedGrains.length) throw new Error('Search Console history could not be read in full');
    const facts = rows.flatMap(row => typeof row.page === 'string' && row.page
        && typeof row.clicks === 'number' && typeof row.impressions === 'number'
        ? [{ page: row.page, clicks: row.clicks, impressions: row.impressions }] : []);
    if (!facts.length) return { status: 'no_data', ...dates };

    const runId = run.data.id;
    const seedUrl = run.data.seed_url;
    const [snapshots, links] = await Promise.all([
        // A crawl is capped at 500 pages. requested_url already stores the normalized URL.
        admin.from('site_page_snapshots').select('*').eq('organization_id', organizationId).eq('client_id', clientId)
            .eq('run_id', runId).order('observed_at').order('id').range(0, 999),
        loadRunLinks(admin, organizationId, clientId, runId),
    ]);
    if (snapshots.error) throw new Error('Unable to read completed crawl');
    const pages = rowsToSitePageObservations({ seedUrl, snapshots: snapshots.data ?? [], urls: [], links });
    return {
        status: 'ready', ...dates, daysWithData: days.length,
        ...joinSiteSearchTraffic(configuredSiteScope(seedUrl), pages, facts),
    };
}
