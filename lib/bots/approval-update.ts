import { BOT_ACTOR_TIME_ZONE } from './keys';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/;
const TOP_FIELDS = new Set(['approval', 'items']);
const APPROVAL_FIELDS = new Set(['approvedBy', 'approvedAt']);
const ITEM_FIELDS = new Set(['itemId', 'position', 'version', 'status', 'scheduledDate', 'scheduledTime', 'holdReason']);
const FORBIDDEN = new Set(['send', 'stage', 'status', 'sentAt', 'expiresAt', 'link', 'organizationId', 'revoke', 'role', 'share', 'token', 'tokenHash', 'userId']);

type PublishStatus = 'scheduled' | 'published' | 'on_hold';

type ItemSelector = { itemId: string; position?: never } | { position: number; itemId?: never };

type BotApprovalUpdateItem = ItemSelector & {
    version: number;
    status: PublishStatus;
    scheduledOn: string | null;
    scheduledTime: string | null;
    holdReason: string | null;
};

interface BotApprovalUpdateCommand {
    approval: { approvedBy: string; approvedAt: string | null } | null;
    items: BotApprovalUpdateItem[];
}

type ParseFailure = { ok: false; status: 400 | 403; code: string; error: string };
type ParseResult = { ok: true; command: BotApprovalUpdateCommand } | ParseFailure;

function invalid(error: string): ParseFailure {
    return { ok: false, status: 400, code: 'invalid_request', error };
}

function unexpectedFields(value: Record<string, unknown>, allowed: ReadonlySet<string>): ParseFailure | null {
    for (const key of Object.keys(value)) {
        if (allowed.has(key)) continue;
        if (['send', 'stage', 'status', 'sentAt'].includes(key) || key.startsWith('released')) {
            return { ok: false, status: 400, code: 'forbidden', error: 'Bots can only update publishing and internal approval fields.' };
        }
        if (FORBIDDEN.has(key)) {
            return { ok: false, status: 403, code: 'forbidden', error: 'This field is forbidden for bot approval updates.' };
        }
        return invalid(`Unexpected field: ${key}.`);
    }
    return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function isApprovalUpdateUuid(value: unknown): value is string {
    return typeof value === 'string' && UUID.test(value);
}

function isDate(value: unknown): value is string {
    if (typeof value !== 'string' || !DATE.test(value) || value.startsWith('0000')) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isClock(value: unknown): value is string {
    return typeof value === 'string' && CLOCK.test(value);
}

function isPositiveInt(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2147483647;
}

function isText(value: unknown, max: number): value is string {
    return typeof value === 'string' && value.length <= max * 2
        && value.isWellFormed() && !value.includes('\0') && [...value].length <= max;
}

export function parseBotApprovalUpdate(body: unknown): ParseResult {
    if (!isRecord(body)) return invalid('Request body must be a JSON object.');
    try {
        if (Buffer.byteLength(JSON.stringify(body)) > 4194304) return invalid('Request exceeds 4 MB.');
    } catch {
        return invalid('Request body cannot be represented as JSON.');
    }
    const bodyFieldsError = unexpectedFields(body, TOP_FIELDS);
    if (bodyFieldsError) return bodyFieldsError;

    let approval: BotApprovalUpdateCommand['approval'] = null;
    if ('approval' in body) {
        if (!isRecord(body.approval)) return invalid('approval must be an object.');
        const approvalFieldsError = unexpectedFields(body.approval, APPROVAL_FIELDS);
        if (approvalFieldsError) return approvalFieldsError;
        const { approvedBy, approvedAt } = body.approval;
        const name = typeof approvedBy === 'string' ? approvedBy.trim() : '';
        if (!name || !isText(name, 120)) return invalid('approvedBy must be 1 to 120 characters.');
        if (approvedAt !== undefined && (typeof approvedAt !== 'string' || !TIMESTAMP.test(approvedAt)
            || !isDate(approvedAt.slice(0, 10)) || !Number.isFinite(Date.parse(approvedAt)))) {
            return invalid('approvedAt must be an ISO-8601 timestamp with an offset.');
        }
        approval = { approvedBy: name, approvedAt: approvedAt ?? null };
    }

    if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 50) {
        return invalid('Add between 1 and 50 items.');
    }
    const items: BotApprovalUpdateItem[] = [];
    const seen = new Set<string | number>();
    for (const item of body.items as unknown[]) {
        if (!isRecord(item)) return invalid('Each item must be an object.');
        const itemFieldsError = unexpectedFields(item, ITEM_FIELDS);
        if (itemFieldsError) return itemFieldsError;
        const { itemId, position, version, scheduledDate, scheduledTime, holdReason } = item;
        let selector: ItemSelector;
        if (isApprovalUpdateUuid(itemId) && position === undefined) {
            selector = { itemId: itemId.toLowerCase() };
        } else if (isPositiveInt(position) && itemId === undefined) {
            selector = { position };
        } else {
            return invalid('Each item needs exactly one itemId UUID or positive integer position.');
        }
        const identity = selector.itemId ?? selector.position;
        if (seen.has(identity)) return invalid('Each item may appear only once.');
        seen.add(identity);
        if (!isPositiveInt(version)) return invalid('Each item needs a positive integer version.');

        const status = item.status === 'on hold' ? 'on_hold' : item.status;
        if (status !== 'scheduled' && status !== 'published' && status !== 'on_hold') {
            return invalid('status must be scheduled, published, or on_hold.');
        }
        if (scheduledDate !== undefined && !isDate(scheduledDate)) return invalid('scheduledDate must be a real YYYY-MM-DD date.');
        if (scheduledTime !== undefined && !isClock(scheduledTime)) return invalid('scheduledTime must be HH:MM in Pacific time.');
        if (holdReason !== undefined && (status !== 'on_hold' || !isText(holdReason, 500))) {
            return invalid('holdReason is allowed only for on_hold and must be at most 500 characters.');
        }
        if (status === 'on_hold' && (scheduledDate !== undefined || scheduledTime !== undefined)) {
            return invalid('on_hold items cannot have a scheduled date or time.');
        }
        if (status !== 'on_hold' && !scheduledDate) return invalid('scheduled and published items require scheduledDate.');
        if (status === 'scheduled' && !scheduledTime) return invalid('scheduled items require scheduledTime.');

        items.push({
            ...selector, version, status,
            scheduledOn: scheduledDate ?? null,
            scheduledTime: scheduledTime ?? null,
            holdReason: holdReason ?? null,
        });
    }
    return { ok: true, command: { approval, items } };
}

const ptOffset = new Intl.DateTimeFormat('en-US', {
    timeZone: BOT_ACTOR_TIME_ZONE,
    timeZoneName: 'longOffset',
});

function offsetMilliseconds(instant: number): number {
    const zone = ptOffset.formatToParts(instant).find(part => part.type === 'timeZoneName')?.value;
    const offset = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(zone ?? '');
    if (!offset) return 0;
    const [, sign, hours, minutes, seconds = '0'] = offset;
    return (sign === '-' ? -1 : 1) * (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000;
}

/** Matches PostgreSQL's PT wall-clock conversion, including DST transition hours. */
export function ptWallTimeToIso(date: string | null, time: string | null = null): string | null {
    const clock = time ?? '00:00';
    if (!isDate(date) || !isClock(clock)) return null;
    const wall = Date.parse(`${date}T${clock}:00Z`);
    const day = 86_400_000;
    const before = wall - offsetMilliseconds(wall - day);
    const after = wall - offsetMilliseconds(wall + day);
    // PostgreSQL chooses the later candidate for a repeated or skipped hour.
    const instant = wall === after + offsetMilliseconds(after) ? after : before;
    return new Date(instant).toISOString();
}
