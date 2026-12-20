import type { SupabaseClient } from '@supabase/supabase-js';
import type { DateSpan } from '@/lib/search-reporting/range';
import { leadWindows } from './leads';
import { readAgencyLeads, readAgencyProfiles } from './store';

function counts<T extends number | null>(initial: T) {
    return { totalLeads: initial, organicLeads: initial, gbpLeads: initial, aiLeads: initial, qualifiedCalls: initial };
}

// Omit unmapped clients. The directory already has the roster, so no clients query is needed.
export async function readAgencySummary(db: SupabaseClient, organizationId: string, span: DateSpan, pacificToday: string) {
    const profiles = await readAgencyProfiles(db, organizationId);
    const clientsByEnd = new Map<string, string[]>();
    const covered = new Map<string, { profileId: number; totals: ReturnType<typeof counts<number>> }>();
    for (const profile of profiles) {
        // As in summary=1, leadWindows rejects non-ok profiles even if old ranges still cover the dates.
        const { end, isWindowCovered } = leadWindows(span, profile, pacificToday);
        if (!isWindowCovered) continue;
        const { clientId, profileId } = profile;
        covered.set(clientId, { profileId, totals: counts(0) });
        const group = clientsByEnd.get(end) ?? [];
        group.push(clientId);
        clientsByEnd.set(end, group);
    }
    const leads = await readAgencyLeads(db, organizationId, span.start, clientsByEnd);
    for (const row of leads) {
        const client = covered.get(row.client_id);
        if (!client || client.profileId !== row.profile_id) continue;
        const { totals } = client;
        totals.totalLeads++;
        if (row.channel_bucket === 'organic') totals.organicLeads++;
        else if (row.channel_bucket === 'gbp') totals.gbpLeads++;
        else if (row.channel_bucket === 'ai') totals.aiLeads++;
        if (row.lead_type === 'Phone Call' && row.is_qualified_call) totals.qualifiedCalls++;
    }
    return Object.fromEntries(profiles.map(({ clientId, syncStatus, lastSyncedAt }) => {
        const totals = covered.get(clientId)?.totals;
        return [clientId, {
            syncStatus, lastSyncedAt, isWindowCovered: !!totals,
            ...(totals ?? counts(null)),
        }];
    }));
}
