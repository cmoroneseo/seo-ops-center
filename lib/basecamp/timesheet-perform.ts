import { timeLogCommentBody, commentTargetFor } from './time-log-comment.ts';
import { BASECAMP_CONFLICT_MESSAGE } from './timesheet-conflict.ts';
import { csvIdentityFor, type ProviderTimesheetEntry } from './timesheet-entry.ts';
import { stampPushedEntryIdentity } from './timesheet-push-identity.ts';
import {
    refuseProviderCreate,
    PROVIDER_CREATE_REFUSAL_MESSAGE,
} from './provider-origin.ts';
import {
    selectAdoptableTimesheetEntry,
    type AdoptableTimesheetEntry,
    type AuthorizedTimeLogContext,
    type CanonicalTimeLog,
} from './timesheet-post-route.ts';

export interface TimesheetSyncIO {
    isConfigured(): boolean;
    deleteEntry(entryId: string | number): Promise<boolean>;
    updateEntry(
        entryId: string | number,
        fields: { date: string; hours: number; description?: string; personId?: number },
    ): Promise<'ok' | 'not_found' | 'error'>;
    createEntry(
        recordingId: number,
        fields: { date: string; hours: number; description?: string; personId?: number },
    ): Promise<{ id: number; appUrl?: string } | null>;
    listEntries(projectId: string): Promise<AdoptableTimesheetEntry[]>;
    readEntry(
        projectId: string,
        entryId: string,
    ): Promise<ProviderTimesheetEntry | 'missing' | 'unavailable'>;
    createComment(projectId: string, todoId: string, content: string): Promise<number | null>;
    readComment(projectId: string, commentId: string): Promise<{ content: string } | 'not_found' | 'error'>;
    updateComment(projectId: string, commentId: string, content: string): Promise<'ok' | 'not_found' | 'error'>;
    readCommentId(log: CanonicalTimeLog): Promise<string | null>;
    saveCommentId(log: CanonicalTimeLog, id: number): Promise<void>;
    clearProviderLink(log: CanonicalTimeLog): Promise<void>;
    recordError(log: CanonicalTimeLog, message: string): Promise<void>;
    markSynced(
        log: CanonicalTimeLog,
        patch: { entryId?: string | number; projectId: string; recordingId: string | number },
    ): Promise<void>;
    writeFingerprint(log: CanonicalTimeLog, fingerprint: string): Promise<string | null>;
    cacheRecording(log: CanonicalTimeLog, recordingId: string | number | null): Promise<void>;
    claimedEntryIds(
        organizationId: string,
        entryIds: Array<string | number>,
    ): Promise<Array<string | number | null | undefined>>;
}

async function syncTimeLogComment(
    io: TimesheetSyncIO, log: CanonicalTimeLog, projectId: string, entryCreated: boolean, allowCreate: boolean,
) {
    const todoId = commentTargetFor(log, projectId);
    if (!todoId) return;
    const content = timeLogCommentBody({ description: log.description, taskTitle: log.taskTitle ?? null });
    try {
        const commentId = await io.readCommentId(log);
        if (commentId) {
            const previous = await io.readComment(projectId, commentId);
            if (previous === 'error') {
                console.error('[Basecamp timesheet] comment read failed');
                return;
            }
            if (previous !== 'not_found') {
                if (previous.content === (content ?? '')) return;
                const result = await io.updateComment(projectId, commentId, content ?? '');
                if (result === 'error') console.error('[Basecamp timesheet] comment update failed');
                if (result !== 'not_found') return;
            }
        } else if (!entryCreated) {
            return;
        }

        if (content && allowCreate) {
            const id = await io.createComment(projectId, todoId, content);
            if (id != null) await io.saveCommentId(log, id);
        }
    } catch (error) {
        console.error('[Basecamp timesheet] comment failed:', error);
    }
}

/**
 * The create-or-update the UI's timesheet route runs after the shared
 * authorization gate. Bot time calls this same function.
 */
export function createTimesheetPerformer(io: TimesheetSyncIO) {
    return async function performAuthorizedTimesheet(
        body: Record<string, unknown>,
        context: AuthorizedTimeLogContext,
    ): Promise<Response> {
        if (!io.isConfigured()) {
            return Response.json({ error: 'Basecamp not configured', configured: false }, { status: 503 });
        }

        const { log } = context;
        const allowCreate = body.createIfMissing === true;
        if (body.action === 'remove') {
            const ok = await io.deleteEntry(context.entryId!);
            if (ok) await io.clearProviderLink(log);
            return Response.json({ success: ok });
        }

        if (log.status !== 'logged' || !(log.hours > 0)) {
            return Response.json({ skipped: true, reason: 'not a logged entry with hours' });
        }

        const failSync = async (message: string, conflict = false) => {
            await io.recordError(log, message);
            return Response.json({ success: false, ...(conflict ? { conflict } : {}), error: message });
        };
        const projectId = context.projectId!;
        const stampIdentity = (entryId: string | number) => stampPushedEntryIdentity({
            readEntry: (pid, eid) => io.readEntry(pid, eid),
            writeFingerprint: fingerprint => io.writeFingerprint(log, fingerprint),
        }, String(projectId), String(entryId));
        const entryFields = {
            date: log.date.slice(0, 10),
            hours: log.hours,
            description: log.description || undefined,
            personId: log.personId || undefined,
        };

        if (log.basecampEntryId) {
            let remote: Awaited<ReturnType<TimesheetSyncIO['readEntry']>>;
            try {
                remote = await io.readEntry(projectId, String(log.basecampEntryId));
            } catch {
                remote = 'unavailable';
            }
            if (remote === 'unavailable') {
                // A failed read leaves the entry unverified, so retry before writing.
                return failSync('Could not verify the Basecamp entry. Try again.');
            }
            if (remote !== 'missing') {
                // Legacy rows and remote entries with missing identity fields have no
                // comparable pair. Keep the existing update behavior after a good read.
                // The CSV identity excludes description, so description-only edits go undetected.
                const fingerprint = csvIdentityFor(remote);
                if (fingerprint !== null && log.importFingerprint != null && fingerprint !== log.importFingerprint) {
                    return failSync(BASECAMP_CONFLICT_MESSAGE, true);
                }
            }
            // For a missing read, let the PUT's not_found result drive the existing recovery path.
            const result = await io.updateEntry(log.basecampEntryId, entryFields);
            if (result === 'ok') {
                await io.markSynced(log, {
                    projectId,
                    recordingId: context.recordingId!,
                });
                await stampIdentity(log.basecampEntryId);
                await syncTimeLogComment(io, log, projectId, false, allowCreate);
                return Response.json({ success: true, entryId: log.basecampEntryId });
            }
            if (result === 'error') {
                return failSync('Basecamp rejected the update — check the entry in Basecamp.');
            }
            if (!allowCreate) return failSync('The linked time entry is missing in Basecamp.');
        } else if (!allowCreate) {
            return Response.json({ skipped: true, reason: 'not synced yet' });
        }

        const refusal = refuseProviderCreate(log);
        if (refusal) {
            return Response.json(
                { skipped: true, reason: PROVIDER_CREATE_REFUSAL_MESSAGE[refusal] },
            );
        }

        const recordingId = Number(context.recordingId);
        await io.cacheRecording(log, context.recordingId);

        let adoptedEntryId: string | null = null;
        const priorCandidates = log.basecampSyncError
            ? await io.listEntries(projectId)
            : [];
        if (priorCandidates.length > 0) {
            const claimedEntryIds = await io.claimedEntryIds(
                log.organizationId,
                priorCandidates.map(entry => entry.id),
            );
            adoptedEntryId = selectAdoptableTimesheetEntry(priorCandidates, {
                recordingId: String(recordingId),
                date: entryFields.date,
                hours: entryFields.hours,
                description: log.description,
            }, claimedEntryIds);
        }

        const created = adoptedEntryId
            ? { id: Number(adoptedEntryId), appUrl: undefined as string | undefined }
            : await io.createEntry(recordingId, entryFields);
        if (!created) {
            return failSync('Basecamp rejected the entry — check that the Timesheet tool is enabled on the project.');
        }

        await io.markSynced(log, {
            entryId: created.id,
            projectId,
            recordingId,
        });
        await stampIdentity(created.id);

        await syncTimeLogComment(io, log, projectId, true, allowCreate);

        return Response.json({ success: true, entryId: created.id, appUrl: created.appUrl });
    };
}
