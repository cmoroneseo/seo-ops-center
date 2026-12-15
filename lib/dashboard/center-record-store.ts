import type { SupabaseClient } from '@supabase/supabase-js';
import type { RecordInput } from './center-records';

export async function subjectExists(
    db: SupabaseClient,
    organizationId: string,
    kind: RecordInput['kind'] | 'assignee',
    subject: string,
) {
    const member = kind === 'checkin' || kind === 'assignee';
    const { data, error } = await db
        .from(member ? 'organization_members' : 'clients')
        .select('id')
        .eq('organization_id', organizationId)
        .eq(member ? 'user_id' : 'id', subject)
        .maybeSingle();
    return !error && !!data;
}

export async function appendRecord(
    admin: SupabaseClient,
    owner: { organizationId: string; userId: string },
    input: RecordInput,
) {
    const stream = {
        organization_id: owner.organizationId,
        owner_id: owner.userId,
        kind: input.kind,
        subject_id: input.subject,
        record_key: input.key,
    };
    const records = admin.from('owner_operations_records');
    const { data, error: readError } = await records
        .select('revision')
        .match(stream)
        .order('revision', { ascending: false })
        .limit(1)
        .maybeSingle();
    if (readError) return 503;
    const latest = data?.revision ?? 0;
    if (input.revision !== latest) return 409;

    // The unique constraint handles two writers that read the same revision.
    const { error } = await records.insert({ ...stream, revision: latest + 1, body: input.body });
    return error ? (error.code === '23505' ? 409 : 503) : 201;
}
