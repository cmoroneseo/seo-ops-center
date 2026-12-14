import { createClient } from './client';
import type {
    AnswerBrief,
    TopicalMap,
    TopicalMapSilo,
    TopicalMapRecord,
    TopicalMapProfile,
    TopicalMapStatus,
    PageType,
    MapRecordAction,
    MapRecordStatus,
    SearchIntent,
} from '../types';
import { createTask } from './tasks';
import {
    approvalTaskDescription,
    cleanOptionalText,
    isRecordSource,
    isSpecStatus,
    normalizeOutgoingLinks,
    normalizeScopeExclusions,
    scheduledForValue,
    type ManualRecordDraft,
    type SpecFieldPatch,
} from '../topical-map/spec';
import { briefFromRow } from '../topical-map/answer-brief';
import { planRecordApproval } from '../content/approve';
import { approveRecordPatch, productionFromRow, productionUpdates, readWorkMonth } from '../topical-map/production';
import { profileFromStored, profileToStored } from '../topical-map/profile';

export const MISSING_PRODUCTION_COLUMN = 'Content status cannot be saved until the database update is applied.';

/** A missing production column is reported in plain language. Other errors pass through. */
export function recordUpdateError(
    error: { code?: string; message?: string },
    wroteProduction: boolean,
): string {
    if (wroteProduction && (error.code === '42703' || error.code === 'PGRST204')) return MISSING_PRODUCTION_COLUMN;
    return error.message || 'Failed to save change';
}

// ─── Row Mappers ────────────────────────────────────────────────────────────

export function rowToTopicalMap(row: Record<string, unknown>): TopicalMap {
    return {
        id: String(row.id),
        organizationId: String(row.organization_id),
        clientId: String(row.client_id),
        version: Number(row.version),
        status: row.status as TopicalMapStatus,
        title: String(row.title ?? ''),
        architectureSummary: row.architecture_summary ? String(row.architecture_summary) : undefined,
        seedInput: (row.seed_input as TopicalMap['seedInput']) ?? { rivals: [], focusTopics: [] },
        generationMetadata: (row.generation_metadata as TopicalMap['generationMetadata']) ?? {},
        createdBy: row.created_by ? String(row.created_by) : undefined,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
    };
}

export function rowToSilo(row: Record<string, unknown>): TopicalMapSilo {
    return {
        id: String(row.id),
        mapId: String(row.map_id),
        organizationId: String(row.organization_id),
        name: String(row.name),
        description: row.description ? String(row.description) : undefined,
        hubUrl: row.hub_url ? String(row.hub_url) : undefined,
        searchIntent: (row.search_intent as SearchIntent) ?? 'informational',
        sortOrder: Number(row.sort_order ?? 0),
    };
}

function briefField(value: unknown): { answerBrief?: AnswerBrief } {
    const brief = briefFromRow(value);
    return brief ? { answerBrief: brief } : {};
}

export function rowToRecord(row: Record<string, unknown>): TopicalMapRecord {
    return {
        id: String(row.id),
        siloId: String(row.silo_id),
        mapId: String(row.map_id),
        organizationId: String(row.organization_id),
        parentRecordId: row.parent_record_id ? String(row.parent_record_id) : undefined,
        pageType: (row.page_type as PageType) ?? 'other',
        contentCategory: row.content_category ? String(row.content_category) : undefined,
        action: (row.action as MapRecordAction) ?? 'create',
        title: String(row.title),
        targetQuery: String(row.target_query ?? ''),
        wordCountMin: Number(row.word_count_min ?? 0),
        wordCountMax: Number(row.word_count_max ?? 0),
        buildPhase: Number(row.build_phase ?? 1),
        refreshIntervalDays: row.refresh_interval_days != null ? Number(row.refresh_interval_days) : undefined,
        searchVolumeMonthly: row.search_volume_monthly != null ? Number(row.search_volume_monthly) : undefined,
        keywordDifficulty: row.keyword_difficulty != null ? Number(row.keyword_difficulty) : undefined,
        scopeExclusions: normalizeScopeExclusions(row.scope_exclusions),
        outgoingLinks: normalizeOutgoingLinks(row.outgoing_links),
        answerFirst60: cleanOptionalText(row.answer_first_60),
        uniqueAngle: cleanOptionalText(row.unique_angle),
        ...briefField(row.answer_brief),
        scheduledFor: scheduledForValue(row.scheduled_for),
        specStatus: isSpecStatus(row.spec_status) ? row.spec_status : undefined,
        source: isRecordSource(row.source) ? row.source : undefined,
        status: (row.status as MapRecordStatus) ?? 'pending',
        ...productionFromRow(row),
        sitePageId: row.site_page_id ? String(row.site_page_id) : undefined,
        matchedUrl: row.matched_url ? String(row.matched_url) : undefined,
        taskId: row.task_id ? String(row.task_id) : undefined,
        reviewerNotes: row.reviewer_notes ? String(row.reviewer_notes) : undefined,
        sortOrder: Number(row.sort_order ?? 0),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
    };
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

export async function getTopicalMap(mapId: string): Promise<TopicalMap | null> {
    const supabase = createClient();
    if (!supabase) return null;

    const { data } = await supabase
        .from('topical_maps')
        .select('*')
        .eq('id', mapId)
        .maybeSingle();

    return data ? rowToTopicalMap(data) : null;
}

export async function upsertTopicalMap(
    map: Partial<TopicalMap> & { organizationId: string; clientId: string },
): Promise<{ data: TopicalMap | null; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { data: null, error: 'Supabase not initialized' };

    const row: Record<string, unknown> = {
        organization_id: map.organizationId,
        client_id: map.clientId,
    };
    if (map.id !== undefined) row.id = map.id;
    if (map.version !== undefined) row.version = map.version;
    if (map.status !== undefined) row.status = map.status;
    if (map.title !== undefined) row.title = map.title;
    if (map.architectureSummary !== undefined) row.architecture_summary = map.architectureSummary;
    if (map.seedInput !== undefined) row.seed_input = map.seedInput;
    if (map.generationMetadata !== undefined) row.generation_metadata = map.generationMetadata;
    if (map.createdBy !== undefined) row.created_by = map.createdBy;
    row.updated_at = new Date().toISOString();

    const { data, error } = await supabase
        .from('topical_maps')
        .upsert(row)
        .select()
        .single();

    if (error) return { data: null, error: error.message };
    return { data: rowToTopicalMap(data) };
}

export async function createSilosAndRecords(
    silos: Array<Record<string, unknown>>,
    records: Array<Record<string, unknown>>,
): Promise<{ success: boolean; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };

    if (silos.length > 0) {
        const { error: siloError } = await supabase.from('topical_map_silos').insert(silos);
        if (siloError) return { success: false, error: siloError.message };
    }

    if (records.length > 0) {
        const { error: recordError } = await supabase.from('topical_map_records').insert(records);
        if (recordError) return { success: false, error: recordError.message };
    }

    return { success: true };
}

export async function getTopicalMapByClient(
    clientId: string,
    throwOnError = false,
): Promise<{ map: TopicalMap | null; silos: TopicalMapSilo[]; records: TopicalMapRecord[] }> {
    const supabase = createClient();
    if (!supabase && throwOnError) throw Error('Topical map unavailable');
    if (!supabase) return { map: null, silos: [], records: [] };

    const { data: mapRow, error } = await supabase
        .from('topical_maps')
        .select('*')
        .eq('client_id', clientId)
        .neq('status', 'archived')
        .order('version', { ascending: false })
        .limit(1)
        .maybeSingle();

    if (throwOnError && error) throw error;
    if (!mapRow) return { map: null, silos: [], records: [] };
    const map = rowToTopicalMap(mapRow);

    const [silosResult, recordsResult] = await Promise.all([
        supabase.from('topical_map_silos').select('*').eq('map_id', map.id).order('sort_order'),
        supabase.from('topical_map_records').select('*').eq('map_id', map.id).order('sort_order'),
    ]);

    if (throwOnError && (silosResult.error || recordsResult.error)) throw Error('Topical map incomplete');
    return {
        map,
        silos: (silosResult.data ?? []).map(rowToSilo),
        records: (recordsResult.data ?? []).map(rowToRecord),
    };
}

export async function updateRecord(
    recordId: string,
    patch: Partial<Omit<TopicalMapRecord, 'id' | 'mapId' | 'organizationId' | 'createdAt'>>,
): Promise<{ success: boolean; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };

    const row: Record<string, unknown> = {};
    if (patch.siloId !== undefined) row.silo_id = patch.siloId;
    if (patch.parentRecordId !== undefined) row.parent_record_id = patch.parentRecordId;
    if (patch.pageType !== undefined) row.page_type = patch.pageType;
    if (patch.contentCategory !== undefined) row.content_category = patch.contentCategory;
    if (patch.action !== undefined) row.action = patch.action;
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.targetQuery !== undefined) row.target_query = patch.targetQuery;
    if (patch.wordCountMin !== undefined) row.word_count_min = patch.wordCountMin;
    if (patch.wordCountMax !== undefined) row.word_count_max = patch.wordCountMax;
    if (patch.buildPhase !== undefined) row.build_phase = patch.buildPhase;
    if (patch.refreshIntervalDays !== undefined) row.refresh_interval_days = patch.refreshIntervalDays;
    if (patch.searchVolumeMonthly !== undefined) row.search_volume_monthly = patch.searchVolumeMonthly;
    if (patch.keywordDifficulty !== undefined) row.keyword_difficulty = patch.keywordDifficulty;
    if (patch.scopeExclusions !== undefined) row.scope_exclusions = patch.scopeExclusions;
    if (patch.outgoingLinks !== undefined) row.outgoing_links = patch.outgoingLinks;
    if (patch.answerFirst60 !== undefined) row.answer_first_60 = patch.answerFirst60.trim() ? patch.answerFirst60.trim() : null;
    if (patch.uniqueAngle !== undefined) row.unique_angle = patch.uniqueAngle.trim() ? patch.uniqueAngle.trim() : null;
    if (patch.scheduledFor !== undefined) row.scheduled_for = patch.scheduledFor || null;
    if (patch.specStatus !== undefined) row.spec_status = patch.specStatus;
    if (patch.reviewerNotes !== undefined) row.reviewer_notes = patch.reviewerNotes;
    if (patch.status !== undefined) row.status = patch.status;
    if (typeof patch.taskId === 'string' && patch.taskId.trim()) row.task_id = patch.taskId.trim();
    const production = productionUpdates(patch);
    if (!production.ok) return { success: false, error: production.error };
    Object.assign(row, production.row);
    row.updated_at = new Date().toISOString();

    const { error } = await supabase.from('topical_map_records').update(row).eq('id', recordId);
    if (error) {
        const wroteProduction = Object.keys(production.row).length > 0;
        const missingColumn = wroteProduction && (error.code === '42703' || error.code === 'PGRST204');
        if (missingColumn) {
            const rest = { ...row };
            for (const key of Object.keys(production.row)) delete rest[key];
            const productionOnly = Object.keys(rest).every(key => key === 'updated_at');
            if (!productionOnly) {
                const retry = await supabase.from('topical_map_records').update(rest).eq('id', recordId);
                if (!retry.error) return { success: true };
            }
        }
        return { success: false, error: recordUpdateError(error, wroteProduction) };
    }
    return { success: true };
}

export async function approveRecord(
    record: TopicalMapRecord,
    organizationId: string,
    clientId: string,
    userId?: string,
    workMonth?: string | null,
): Promise<{ success: boolean; taskId?: string; error?: string }> {
    let month: string | undefined;
    if (workMonth !== undefined && workMonth !== null) {
        const parsed = readWorkMonth(workMonth);
        if (!parsed) return { success: false, error: 'Month needs a real month.' };
        month = parsed;
    }

    const plan = planRecordApproval(record);
    let taskId = plan.taskId;
    if (plan.createTask) {
        const description = approvalTaskDescription(record);
        const taskResult = await createTask({
            organizationId,
            clientId,
            title: record.title,
            description,
            category: 'content',
            priority: 'medium',
            tags: [record.pageType, record.contentCategory].filter(Boolean) as string[],
            createdBy: userId,
        });
        if (!taskResult.success || !taskResult.data) {
            return { success: false, error: taskResult.error ?? 'Could not create the task for this page.' };
        }
        taskId = taskResult.data.id;
    }
    if (!taskId) return { success: false, error: 'Could not create the task for this page.' };

    const patch = {
        ...approveRecordPatch(taskId, record.productionStatus),
        ...(month ? { workMonth: month } : {}),
    };
    const updateResult = await updateRecord(record.id, patch);
    if (!updateResult.success) return { success: false, error: updateResult.error };
    return { success: true, taskId };
}

export async function fetchSpecEnabled(clientId: string): Promise<boolean> {
    try {
        const response = await fetch(`/api/topical-map/records?clientId=${encodeURIComponent(clientId)}`);
        if (!response.ok) return false;
        const body = await response.json() as { enabled?: unknown };
        return body.enabled === true;
    } catch {
        return false;
    }
}

export async function createManualRecord(
    input: ManualRecordDraft & { clientId: string; siloId: string },
): Promise<{ record: TopicalMapRecord | null; error?: string }> {
    return sendRecord('/api/topical-map/records', 'POST', input);
}

export async function updateRecordSpec(
    clientId: string,
    recordId: string,
    patch: SpecFieldPatch,
): Promise<{ record: TopicalMapRecord | null; error?: string }> {
    return sendRecord('/api/topical-map/records', 'PATCH', { clientId, recordId, ...patch });
}

async function sendRecord(
    url: string,
    method: 'POST' | 'PATCH',
    body: unknown,
): Promise<{ record: TopicalMapRecord | null; error?: string }> {
    try {
        const response = await fetch(url, {
            method,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
        const payload = await response.json().catch(() => ({})) as { record?: TopicalMapRecord; error?: unknown };
        if (!response.ok || !payload.record) {
            return { record: null, error: typeof payload.error === 'string' ? payload.error : 'Unable to save the record.' };
        }
        return { record: payload.record };
    } catch {
        return { record: null, error: 'Unable to save the record.' };
    }
}

// ─── Business Profile ───────────────────────────────────────────────────────

export async function getClientProfile(clientId: string): Promise<TopicalMapProfile | null> {
    const supabase = createClient();
    if (!supabase) return null;

    const { data } = await supabase
        .from('clients')
        .select('custom_fields')
        .eq('id', clientId)
        .single();

    return profileFromStored((data?.custom_fields as Record<string, unknown>)?.topical_map_profile);
}

export async function saveClientProfile(
    clientId: string,
    profile: TopicalMapProfile | Pick<TopicalMapProfile, 'rivals'>,
    { preserveKeywords = false } = {},
): Promise<{ success: boolean; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };

    const { data: existing, error: readError } = await supabase
        .from('clients')
        .select('custom_fields')
        .eq('id', clientId)
        .single();

    const customFields = (existing?.custom_fields as Record<string, unknown>) ?? {};
    if (!('brandName' in profile) || preserveKeywords) {
        if (readError) return { success: false, error: readError.message };
        const stored = customFields.topical_map_profile;
        const changes = 'brandName' in profile ? profileToStored(profile) : { rivals: profile.rivals };
        delete changes.keywords;
        customFields.topical_map_profile = {
            ...(stored && typeof stored === 'object' ? stored : {}),
            ...changes,
        };
    } else {
        customFields.topical_map_profile = profileToStored(profile);
    }

    const { error } = await supabase
        .from('clients')
        .update({ custom_fields: customFields })
        .eq('id', clientId);

    if (error) return { success: false, error: error.message };
    return { success: true };
}
