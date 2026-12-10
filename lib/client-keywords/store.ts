import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeTrackerQuery } from '../search-reporting/tracker';
import type { ClientKeyword, ClientKeywordFields } from './keywords';
import { planSeedChanges } from './keywords';

export interface ClientKeywordScope {
    clientId: string;
    organizationId: string;
}

export interface ClientKeywordStore {
    list(scope: ClientKeywordScope, ids?: string[]): Promise<ClientKeyword[]>;
    add(scope: ClientKeywordScope, fields: ClientKeywordFields, userId: string): Promise<ClientKeyword>;
    update(scope: ClientKeywordScope, id: string, fields: Partial<ClientKeywordFields & { active: boolean }>): Promise<ClientKeyword | null>;
    saveSeeds(scope: ClientKeywordScope, previous: string[], selected: string[], userId: string): Promise<ClientKeyword[]>;
}

const COLUMNS = 'id, keyword, normalized_key, intent, service, location, priority, source, active, tags';

function rowToKeyword({ normalized_key, ...fields }: Omit<ClientKeyword, 'normalizedKey'> & { normalized_key: string }): ClientKeyword {
    return { ...fields, normalizedKey: normalized_key };
}

export function createClientKeywordStore(supabase: SupabaseClient): ClientKeywordStore {
    async function list(scope: ClientKeywordScope, ids?: string[]) {
        if (ids?.length === 0) return [];
        const keywords: ClientKeyword[] = [];
        const pageSize = 500;
        for (let offset = 0; ; offset += pageSize) {
            let query = supabase.from('client_keywords').select(COLUMNS)
                .eq('organization_id', scope.organizationId)
                .eq('client_id', scope.clientId)
                .eq('active', true)
                .order('created_at')
                .order('id');
            if (ids) query = query.in('id', ids);
            const { data, error } = await query.range(offset, offset + pageSize - 1);
            if (error) throw error;
            keywords.push(...data.map(rowToKeyword));
            if (data.length < pageSize) return keywords;
        }
    }

    async function insertNew(scope: ClientKeywordScope, fields: ClientKeywordFields[], userId: string) {
        const { data, error } = await supabase.from('client_keywords')
            .upsert(fields.map(field => ({
                ...field,
                organization_id: scope.organizationId,
                client_id: scope.clientId,
                created_by: userId,
            })), { onConflict: 'client_id,normalized_key', ignoreDuplicates: true })
            .select(COLUMNS);
        if (error) throw error;
        return data.map(rowToKeyword);
    }

    async function setActiveByKey(scope: ClientKeywordScope, keys: string[], active: boolean) {
        const updated: ClientKeyword[] = [];
        // PostgREST's in-list requires escaping quotes and backslashes in keyword text.
        // Small batches keep the URL bounded for multi-byte seed keywords.
        const batchSize = 5;
        for (let offset = 0; offset < keys.length; offset += batchSize) {
            const values = keys.slice(offset, offset + batchSize).map(key => `"${key.replace(/["\\]/g, '\\$&')}"`);
            const { data, error } = await supabase.from('client_keywords').update({ active })
                .eq('organization_id', scope.organizationId)
                .eq('client_id', scope.clientId)
                .filter('normalized_key', 'in', `(${values.join(',')})`)
                .eq('active', !active)
                .select(COLUMNS);
            if (error) throw error;
            updated.push(...data.map(rowToKeyword));
        }
        return updated;
    }

    return {
        list,
        async add(scope, fields, userId) {
            const [inserted] = await insertNew(scope, [fields], userId);
            if (inserted) return inserted;

            const key = normalizeTrackerQuery(fields.keyword);
            const [reactivated] = await setActiveByKey(scope, [key], true);
            if (reactivated) return reactivated;

            const { data, error } = await supabase.from('client_keywords').select(COLUMNS)
                .eq('organization_id', scope.organizationId)
                .eq('client_id', scope.clientId)
                .eq('normalized_key', key)
                .single();
            if (error) throw error;
            return rowToKeyword(data);
        },
        async update(scope, id, fields) {
            const { data, error } = await supabase.from('client_keywords').update(fields)
                .eq('organization_id', scope.organizationId)
                .eq('client_id', scope.clientId)
                .eq('id', id)
                .select(COLUMNS)
                .maybeSingle();
            if (error) throw error;
            return data ? rowToKeyword(data) : null;
        },
        async saveSeeds(scope, previous, selected, userId) {
            const changes = planSeedChanges(previous, selected);
            if (changes.add.length > 0) {
                await insertNew(scope, changes.add.map(keyword => ({
                    keyword, source: 'manual', intent: null, service: null, location: null, priority: null,
                })), userId);
                await setActiveByKey(scope, changes.add.map(normalizeTrackerQuery), true);
            }
            await setActiveByKey(scope, changes.deactivate, false);
            return list(scope);
        },
    };
}
