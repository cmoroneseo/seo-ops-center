import { createUserSupabaseClient } from '../supabase/server';

export async function currentStrategy(org: string, client: string) {
    const db = await createUserSupabaseClient();
    const { data } = await db.from('campaign_plans')
        .select('id,title,status,summary,start_date,target_review_date')
        .eq('organization_id', org).eq('client_id', client).neq('status', 'archived')
        .order('created_at', { ascending: false }).order('id').limit(1).maybeSingle().throwOnError();
    return data;
}
