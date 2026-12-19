import { createAdminClient } from '@/lib/supabase/admin';
import { ptToday } from '@/lib/sync/months';
import { chunkList } from './fact-read';
import type { SearchReportingAdmin } from './load';
import { eachDate, pageKeyOnDomain, resolveClientDomain } from './tracked-pages';
import {
    readPages, readTrackedHistory, rowToTrackedPage, TRACKED_COLUMNS, type TrackedPageRecord,
} from './tracked-pages-load';
import { checkpointWindow, type TrackedPagePriority } from './tracked-pages-verdict';

type Inventory = { domain: string | null; pages: TrackedPageRecord[]; dates: Set<string> };

/** organizationId comes from the authenticated dashboard session. Tracked rows
 * have no organization_id, so scope the inventory through the client FK. */
export async function loadTrackedPagePriorities(
    organizationId: string,
    now: Date,
    admin: SearchReportingAdmin = createAdminClient() as unknown as SearchReportingAdmin,
): Promise<TrackedPagePriority[]> {
    const today = ptToday(now);
    const rows = await readPages(() => admin.from('client_tracked_pages')
        .select('client_id,' + TRACKED_COLUMNS + ',clients!inner(domain)')
        .eq('clients.organization_id', organizationId)
        .eq('clients.status', 'active')
        .order('client_id').order('page_key'));
    const inventory = new Map<string, Inventory>();
    for (const row of rows) {
        const clientId = row.client_id;
        const [page] = rowToTrackedPage(row);
        if (typeof clientId !== 'string' || !page) continue;
        const window = checkpointWindow(page.event_date, today);
        if (!window) continue;
        const client = row.clients as { domain?: string | null };
        const entry = inventory.get(clientId) ?? { domain: client.domain ?? null, pages: [], dates: new Set<string>() };
        entry.pages.push(page);
        const start = page.tracking_mode === 'launch' ? window.postStart : window.preStart;
        for (const date of eachDate(start, window.postEnd)) entry.dates.add(date);
        inventory.set(clientId, entry);
    }

    const priorities: TrackedPagePriority[] = [];
    for (const ids of chunkList([...inventory.keys()], 30)) {
        const links = await readPages(() => admin.from('client_integrations')
            .select('client_id,site_url:credentials->>site_url')
            .eq('organization_id', organizationId).eq('service', 'gsc')
            .in('sync_status', ['active', 'error']).in('client_id', ids).order('client_id'));
        const properties = new Map(links.flatMap(row =>
            typeof row.client_id === 'string' && typeof row.site_url === 'string' && row.site_url.trim()
                ? [[row.client_id, row.site_url.trim()] as const] : []));
        const connected = ids.filter(id => properties.has(id));
        if (!connected.length) continue;
        const dates = connected.flatMap(id => [...inventory.get(id)!.dates]).sort();
        const days = await readPages(() => admin.from('gsc_history_days')
            .select('id,client_id,property,data_date,is_incomplete,page_limited')
            .eq('organization_id', organizationId).eq('search_type', 'web')
            .in('client_id', connected).gte('data_date', dates[0]).lte('data_date', dates[dates.length - 1])
            .order('data_date').order('id'));

        // Keep one property's facts in memory at a time. readGrainedFacts already
        // runs four paginated week-sized queries concurrently, shared by all URLs.
        for (const clientId of connected) {
            const entry = inventory.get(clientId)!;
            const property = properties.get(clientId)!;
            const domain = resolveClientDomain(entry.domain, property);
            const pages = entry.pages.filter(page => !domain || pageKeyOnDomain(page.page_key, domain));
            const eligible = days.filter(day => day.client_id === clientId && day.property === property &&
                typeof day.data_date === 'string' && entry.dates.has(day.data_date));
            if (!pages.length || !eligible.length) continue;
            const { verdicts } = await readTrackedHistory(admin, eligible, pages, today);
            for (const page of pages) {
                const { verdict, checkpoint, reason } = verdicts[page.page_key];
                if (checkpoint && (verdict === 'Needs CTR fix' || verdict === 'Flat')) {
                    priorities.push({ clientId, pageKey: page.page_key, title: page.title, verdict, checkpoint, reason });
                }
            }
        }
    }
    return priorities;
}
