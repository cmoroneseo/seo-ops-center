import { setTimeout as delay } from 'node:timers/promises';

import type { createAdminClient } from '../supabase/admin.ts';
import type { BotActor, BotOperationRecord, BotTaskRecord } from './handle.ts';
import type { BotTimeLogCommand } from './request.ts';
import type { BotTimerStretch } from './timer.ts';

export const BOT_TIME_LOG_UNAVAILABLE = 'Logging time needs a database update.';

interface FinishedLog {
    id: string;
    taskId: string | null;
    clientId: string;
    date: string;
    hours: number;
    minutes: number;
    description: string;
    /** Checkpoints created before migration 179 omit the note. */
    note?: string | null;
    countsTowardBudget: boolean;
    billable: boolean;
    status: 'logged';
    basecampEntryId: string | null;
    stretches: BotTimerStretch[];
}

type WriteResult =
    | { status: 'saved' | 'recovered'; log: FinishedLog; merged: boolean }
    | { status: 'replayed'; httpStatus: number; body: unknown }
    | { status: 'overlap' }
    | { status: 'changed' }
    | { status: 'unavailable' };

export interface BotTimeLogStore {
    available(requireNote?: boolean): Promise<boolean>;
    relock(operation: BotOperationRecord, now: string): Promise<boolean>;
    write(input: {
        command: BotTimeLogCommand;
        operation: BotOperationRecord;
        actor: BotActor;
        clientId: string | null;
        task: BotTaskRecord | null;
    }): Promise<WriteResult>;
}

type RpcResult = WriteResult | { status: 'retry' };

function missingTimeLogColumn(error: { code?: string; message?: string }): boolean {
    return error.code === '42703' || error.code === 'PGRST204'
        || /column.*\b(?:bot_day_key|note)\b.*does not exist/i.test(error.message ?? '');
}

const RETRY_DELAYS_MS = [25, 50, 100, 200, 400, 800, 1000, 1000, 1000];

export function createBotTimeLogStore(admin: typeof createAdminClient): BotTimeLogStore {
    return {
        async available(requireNote = false) {
            const columns = requireNote ? 'bot_day_key, note' : 'bot_day_key';
            const { error } = await admin().from('time_logs').select(columns).limit(1);
            if (!error) return true;
            if (missingTimeLogColumn(error)) return false;
            throw error;
        },
        async relock(operation, now) {
            const { data, error } = await admin().from('bot_operations')
                .update({ locked_at: now })
                .eq('id', operation.id)
                .eq('status', 'pending')
                .eq('locked_at', operation.lockedAt)
                .select('id')
                .maybeSingle();
            if (error) throw error;
            return Boolean(data);
        },
        async write({ command, operation, actor, clientId, task }) {
            const db = admin();
            const dayKey = command.taskId
                ? `${operation.botKeyId}:task:${command.taskId}:${command.date}`
                : `${operation.botKeyId}:client:${command.clientId}:${command.date}`;
            for (let attempt = 0; ; attempt++) {
                const { data: target, error: readError } = await db.from('time_logs')
                    .select('id, hours, elapsed_seconds')
                    .eq('organization_id', actor.organizationId)
                    .eq('bot_day_key', dayKey)
                    .maybeSingle();
                if (readError) {
                    if (missingTimeLogColumn(readError)) return { status: 'unavailable' };
                    throw readError;
                }
                const { data, error } = await db.rpc('write_bot_time_log', {
                    p_operation_id: operation.id,
                    p_log: {
                        organization_id: actor.organizationId,
                        bot_key_id: operation.botKeyId,
                        bot_day_key: dayKey,
                        client_id: clientId,
                        project_id: task?.projectId ?? null,
                        task_id: command.taskId ?? null,
                        user_id: actor.userId,
                        date: command.date,
                        elapsed_seconds: command.minutes * 60,
                        description: command.description,
                        ...(command.note ? { note: command.note } : {}),
                        category: task?.category ?? null,
                        billable: command.billable,
                        counts_toward_budget: command.countsTowardBudget,
                    },
                    p_expected: target,
                    p_started_at: command.stretch?.startedAt ?? null,
                    p_ended_at: command.stretch?.endedAt ?? null,
                });
                if (error) {
                    if (missingTimeLogColumn(error) || error.code === 'PGRST202') return { status: 'unavailable' };
                    throw error;
                }
                const result = data as RpcResult;
                if (result.status === 'saved' || result.status === 'recovered') {
                    result.log.stretches = result.log.stretches.map(stretch => ({
                        ...stretch,
                        startedAt: new Date(stretch.startedAt).toISOString(),
                        endedAt: new Date(stretch.endedAt).toISOString(),
                    }));
                }
                if (result.status !== 'retry') return result;
                if (attempt === RETRY_DELAYS_MS.length) return { status: 'changed' };
                await delay(RETRY_DELAYS_MS[attempt]);
            }
        },
    };
}
