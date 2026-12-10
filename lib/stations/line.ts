export const STATIONS = [
    'intake_build_sheet', 'onboarding', 'research', 'strategy_build',
    'execute_test', 'measure', 'review_renew',
] as const;

export type Station = typeof STATIONS[number];

const GATE_EXITS = [
    { gate: 'access_tracking_gate', station: 'onboarding' },
    { gate: 'strategy_signoff_gate', station: 'strategy_build' },
] as const satisfies readonly { gate: string; station: Station }[];

type Gate = typeof GATE_EXITS[number]['gate'];

interface GateCheck {
    gate: Gate;
    ok: boolean;
    detail?: string;
}

export interface GateWarning {
    gate: Gate;
    status: 'failed' | 'not_checked';
    detail?: string;
}

const BLOCKER_TYPES = ['us', 'client', 'access', 'tracking'] as const;
export type BlockerType = typeof BLOCKER_TYPES[number];

type Blocker = { blockerType: BlockerType; blockerText: string } | { blockerType: null; blockerText: null };
export type StationPatch = { owner?: string | null; dueDate?: string | null } & Partial<Blocker>;

export const domainErrors = {
    invalid_body: 'Send a JSON object.',
    unknown_station: 'Select a valid station.',
    same_station: 'The client is already in that station.',
    forward_skip_requires_note: 'A forward skip requires a note.',
    invalid_note: 'The note must be text or null.',
    invalid_gate_checks: 'Send at most one boolean check per known gate, with optional text detail.',
    invalid_blocker: 'Set a valid blocker type and nonblank text together, or clear both with null.',
    invalid_owner: 'The owner must be a nonblank label or null.',
    invalid_due_date: 'The due date must be a valid YYYY-MM-DD date or null.',
    empty_patch: 'Send at least one station detail to update.',
} as const;

export type StationDomainError = keyof typeof domainErrors;

function failure<Code extends StationDomainError>(code: Code) {
    return { ok: false, code } as const;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
    return typeof value === 'string' && !value.includes('\0');
}

function isStation(value: unknown): value is Station {
    return STATIONS.some(station => station === value);
}

/** Gate exits in [from, to) apply to forward moves, including skips. */
export function validateTransition(
    from: unknown,
    to: unknown,
    note?: string | null,
    gateChecks: readonly GateCheck[] = [],
) {
    if (!isStation(to) || (from !== null && !isStation(from))) return failure('unknown_station');
    if (from === to) return failure('same_station');
    const gateWarnings: GateWarning[] = [];
    if (from !== null) {
        const start = STATIONS.indexOf(from);
        const end = STATIONS.indexOf(to);
        if (end - start > 1 && !note?.trim()) return failure('forward_skip_requires_note');

        for (const { station, gate } of GATE_EXITS) {
            const exit = STATIONS.indexOf(station);
            if (exit < start || exit >= end) continue;
            const check = gateChecks.find(item => item.gate === gate);
            if (!check) gateWarnings.push({ gate, status: 'not_checked' });
            else if (!check.ok) gateWarnings.push({ gate, status: 'failed', ...(check.detail === undefined ? {} : { detail: check.detail }) });
        }
    }
    return { ok: true, gateWarnings } as const;
}

export function validateBlocker(type: unknown, text: unknown):
    { ok: true; value: Blocker } | ReturnType<typeof failure<'invalid_blocker'>> {
    if (type === null && text === null) return { ok: true, value: { blockerType: null, blockerText: null } };
    const blockerType = BLOCKER_TYPES.find(option => option === type);
    const blockerText = isText(text) ? text.trim() : '';
    if (!blockerType || !blockerText) return failure('invalid_blocker');
    return { ok: true, value: { blockerType, blockerText } };
}

export function parseStationMove(body: unknown) {
    if (!isRecord(body)) return failure('invalid_body');
    const { toStation, note, gateChecks = [] } = body;
    if (!isStation(toStation)) return failure('unknown_station');
    if (note != null && !isText(note)) return failure('invalid_note');
    if (!Array.isArray(gateChecks) || gateChecks.length > GATE_EXITS.length) return failure('invalid_gate_checks');

    const checks: GateCheck[] = [];
    for (const item of gateChecks) {
        if (!isRecord(item)) return failure('invalid_gate_checks');
        const gate = GATE_EXITS.find(exit => exit.gate === item.gate)?.gate;
        const { ok, detail } = item;
        if (!gate || typeof ok !== 'boolean' || (detail !== undefined && !isText(detail))
            || checks.some(check => check.gate === gate)) return failure('invalid_gate_checks');
        checks.push({ gate, ok, detail });
    }
    return { ok: true, toStation, note: note?.trim() || null, gateChecks: checks } as const;
}

function isDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseStationPatch(body: unknown) {
    if (!isRecord(body)) return failure('invalid_body');
    const { owner, dueDate, blockerType, blockerText } = body;
    const patch: StationPatch = {};
    if ('owner' in body) {
        if (owner !== null && (!isText(owner) || !owner.trim())) return failure('invalid_owner');
        patch.owner = owner?.trim() ?? null;
    }
    if ('dueDate' in body) {
        if (dueDate !== null && !isDate(dueDate)) return failure('invalid_due_date');
        patch.dueDate = dueDate;
    }
    if ('blockerType' in body || 'blockerText' in body) {
        const blocker = validateBlocker(blockerType, blockerText);
        if (!blocker.ok) return blocker;
        Object.assign(patch, blocker.value);
    }
    if (Object.keys(patch).length === 0) return failure('empty_patch');
    return { ok: true, patch } as const;
}
