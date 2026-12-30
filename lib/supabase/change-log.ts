import { createClient } from './client';

export interface ClientChangeLogEntry {
    id: string;
    clientId: string;
    dateOfChange: string;
    changedById?: string;
    prevSeoHours?: number;
    newSeoHours?: number;
    prevBlogCount?: number;
    newBlogCount?: number;
    effectiveDate?: string;
    approvalUrl?: string;
    activityLogId?: string;
    status?: 'applied' | 'scheduled' | 'cancelled';
    appliedAt?: string;
    effectiveDateUpdatedAt?: string;
    effectiveDateUpdatedBy?: string;
    notes?: string;
}

export function rowToEntry(row: any): ClientChangeLogEntry {
    return {
        id: row.id,
        clientId: row.client_id,
        dateOfChange: row.date_of_change,
        changedById: row.changed_by_id ?? undefined,
        prevSeoHours: row.prev_seo_hours ?? undefined,
        newSeoHours: row.new_seo_hours ?? undefined,
        prevBlogCount: row.prev_blog_count ?? undefined,
        newBlogCount: row.new_blog_count ?? undefined,
        effectiveDate: row.effective_date ?? undefined,
        approvalUrl: row.approval_url ?? undefined,
        activityLogId: row.activity_log_id ?? undefined,
        status: row.status ?? 'applied',
        appliedAt: row.applied_at ?? undefined,
        effectiveDateUpdatedAt: row.effective_date_updated_at ?? undefined,
        effectiveDateUpdatedBy: row.effective_date_updated_by ?? undefined,
        notes: row.notes ?? undefined,
    };
}

/** Hours in effect at the end of `month`, from the change log. Pure. */
export function seoHoursFromChangeLog(
    entries: readonly ClientChangeLogEntry[],
    month: string,
    currentHours: number,
): number {
    // ISO calendar months compare directly, independent of the browser timezone.
    const sorted = entries
        .filter(e => e.effectiveDate && e.status !== 'scheduled' && e.status !== 'cancelled')
        .sort((a, b) => a.effectiveDate!.localeCompare(b.effectiveDate!)
            || a.dateOfChange.localeCompare(b.dateOfChange));

    let result = sorted[0]?.prevSeoHours ?? currentHours;
    for (const entry of sorted) {
        if (entry.effectiveDate!.slice(0, 7) > month) break;
        result = entry.newSeoHours ?? result;
    }
    return result;
}

export async function getSeoHoursForMonth(
    organizationId: string,
    clientId: string,
    month: string,
    currentHours: number,
): Promise<number | null> {
    const entries = await getClientChangeLog(organizationId, clientId);
    return seoHoursFromChangeLog(entries, month, currentHours);
}

/**
 * Client change history. New entries are written automatically by a DB trigger
 * when seo_hours / blogs_due_per_month change — this is read-only in practice.
 */
export async function getClientChangeLog(
    organizationId: string,
    clientId?: string,
    options?: { throwOnError?: boolean },
): Promise<ClientChangeLogEntry[]> {
    const supabase = createClient();
    try {
        if (!supabase) throw new Error('Supabase unavailable');
        let q = supabase.from('client_change_log').select('*').eq('organization_id', organizationId);
        if (clientId) q = q.eq('client_id', clientId);
        const { data, error } = await q.order('date_of_change', { ascending: false });
        if (error) throw error;
        return (data || []).map(rowToEntry);
    } catch (err) {
        if (options?.throwOnError) throw err;
        console.error('Error fetching client change log:', err);
        return [];
    }
}
