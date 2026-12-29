/** The legacy monthly generator must skip both the plan and any marked line. */
export function shouldGenerateLegacyDeliverable(row: {
    clients?: { status?: string; setup_scope?: { mode?: string } | null } | null;
    custom_fields?: Record<string, unknown> | null;
    title: string;
    cadence: string;
}): boolean {
    if (row.clients?.setup_scope?.mode === 'deliverables' || row.custom_fields?.deliverablesPlan === true) return false;
    if (row.clients?.status && row.clients.status !== 'active') return false;
    return !/^SEO Hours$/i.test(row.title) && row.cadence === 'monthly';
}
