type ReviewAction = 'accept' | 'void';

interface ReviewEntry {
    id: string;
    organizationId: string;
    botKeyId: string | null;
    status: string;
    reviewedBy: string | null;
    voidedAt: string | null;
    importStatus: string;
    basecampEntryId: string | number | null;
}

type ReviewPatch = { reviewed_by: string; reviewed_at: string } & (
    | { status: 'logged' }
    | { voided_at: string; import_status: 'voided'; review_note: string }
);

interface NeedsReviewDeps {
    authenticate(): Promise<{ id: string } | null>;
    findLog(id: string): Promise<ReviewEntry | null>;
    membership(organizationId: string, userId: string): Promise<string | null>;
    save(log: ReviewEntry & { botKeyId: string }, patch: ReviewPatch): Promise<boolean>;
    now(): Date;
}

function error(message: string, status: number) {
    return Response.json({ error: message }, { status });
}

function reviewOutcome(entry: ReviewEntry, action: ReviewAction): Response | undefined {
    if (entry.voidedAt || entry.importStatus === 'voided') {
        return action === 'void'
            ? Response.json({ voided: true, alreadyVoided: true })
            : error('This entry has been voided.', 409);
    }
    if (action === 'accept' && entry.status === 'logged' && entry.reviewedBy) {
        return Response.json({ status: 'logged', alreadyAccepted: true });
    }
    if (entry.status !== 'needs_review') return error('This timer no longer needs review.', 409);
    if (action === 'void' && entry.basecampEntryId !== null) {
        return error('This entry was already sent to Basecamp.', 409);
    }
}

export function createNeedsReviewPost(deps: NeedsReviewDeps) {
    return async (request: Request, id: string): Promise<Response> => {
        try {
            const user = await deps.authenticate();
            if (!user) return error('Unauthorized', 401);
            if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return error('Invalid time entry ID.', 400);

            const payload: { action?: unknown; note?: unknown } | null = await request.json().catch(() => null);
            const { action, note } = payload ?? {};
            if (action !== 'accept' && action !== 'void') return error('Choose accept or void.', 400);
            if (note !== undefined && typeof note !== 'string') return error('Enter a note of up to 500 characters.', 400);
            const trimmedNote = note?.trim();
            if (trimmedNote && trimmedNote.length > 500) return error('Enter a note of up to 500 characters.', 400);

            const entry = await deps.findLog(id);
            if (!entry) return error('Time entry not found.', 404);
            const role = await deps.membership(entry.organizationId, user.id);
            if (role !== 'owner' && role !== 'admin') return error('Forbidden', 403);
            if (!entry.botKeyId) return error('This entry is not a bot timer.', 409);

            const outcome = reviewOutcome(entry, action);
            if (outcome) return outcome;

            const now = deps.now().toISOString();
            const audit = { reviewed_by: user.id, reviewed_at: now };
            const patch: ReviewPatch = action === 'accept'
                ? { ...audit, status: 'logged' }
                : { ...audit, voided_at: now, import_status: 'voided', review_note: trimmedNote || 'Voided from Timesheets' };
            if (await deps.save({ ...entry, botKeyId: entry.botKeyId }, patch)) {
                return Response.json(action === 'accept' ? { status: 'logged' } : { voided: true });
            }

            const current = await deps.findLog(id);
            if (current?.organizationId === entry.organizationId && current.botKeyId === entry.botKeyId) {
                const currentOutcome = reviewOutcome(current, action);
                if (currentOutcome) return currentOutcome;
            }
            return error('This entry changed while you were reviewing it. Refresh and try again.', 409);
        } catch {
            return error('Unable to review time. Try again.', 500);
        }
    };
}
