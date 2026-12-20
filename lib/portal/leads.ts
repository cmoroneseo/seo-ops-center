import type { SupabaseClient } from '@supabase/supabase-js';
import { dateOffset } from '@/lib/gsc/history';
import { rollingSpan } from '@/lib/search-reporting/range';
import { ptToday } from '@/lib/sync/months';
import { configured } from '@/lib/whatconverts/client';
import { syncEnabled } from '@/lib/whatconverts/flags';
import { aggregateLeadMetrics, leadWindows } from '@/lib/whatconverts/leads';
import { leadDatePt } from '@/lib/whatconverts/normalize';
import { readPortalLeadProfile, readPortalLeadRows } from '@/lib/whatconverts/store';
import type { PortalClientScope } from './session';

export async function loadPortalLeads(
    contact: PortalClientScope, db: SupabaseClient, env = process.env, now = new Date(),
) {
    try {
        if (!syncEnabled(env, contact.organizationId) || !configured(env)) return null;
        const profile = await readPortalLeadProfile(db, contact);
        if (profile?.syncStatus !== 'ok') return null;

        // Anchor at yesterday so excluding the unfinished Pacific day still leaves 28 days.
        const today = ptToday(now);
        const windows = leadWindows(rollingSpan(dateOffset(today, -1)), profile, today);
        if (!windows.isWindowCovered) return null;
        const { start, end, priorStart, isPriorWindowCovered } = windows;
        const rows = await readPortalLeadRows(db, profile, isPriorWindowCovered ? priorStart : start, end);
        const { kpis, deltas, trend } = aggregateLeadMetrics(rows.map(row => ({
            ...row, lead_date_pt: leadDatePt(new Date(row.date_created).toISOString()),
        })), windows);
        if (!kpis) return null;
        const { total, organic, gbp, ai, callRates: { answerRate, qualifiedRate } } = kpis;
        return {
            start, end, kpis: { total, organic, gbp, ai, answerRate, qualifiedRate }, deltas,
            trend: trend.map(day => ({ date: day.date, organic: day.organic.total, gbp: day.gbp.total, ai: day.ai.total })),
        };
    } catch {
        // Optional proof must never expose storage errors or block the rest of the portal.
        return null;
    }
}

export type PortalLeads = NonNullable<Awaited<ReturnType<typeof loadPortalLeads>>>;
