const BASE = 'https://app.whatconverts.com/api/v1';
const DAY = 86_400_000;

export interface SyncWindow { startDateIso: string; endDateIso: string }
export interface LeadQuery extends SyncWindow {
    profileId: number;
    accountId?: number;
    pageNumber?: number;
    leadsPerPage?: number;
}
export type RawLead = Record<string, unknown>;
interface Profile { profile_id: number; profile_name: string }
interface Account { account_id: number; account_name: string; profiles: Profile[] }

export class NotConfiguredError extends Error {
    constructor() { super('WhatConverts is not configured.'); }
}
export class WhatConvertsApiError extends Error {
    readonly status: number;
    constructor(status: number) {
        super('WhatConverts request failed (HTTP ' + status + ').');
        this.status = status;
    }
}
export class InvalidProfileError extends WhatConvertsApiError {
    constructor() { super(410); }
}

export function configured(env: NodeJS.ProcessEnv): boolean {
    return Boolean(env.WHATCONVERTS_API_TOKEN?.trim() && env.WHATCONVERTS_API_SECRET?.trim());
}

/** Only explicit UTC instants, with second precision on the wire. Reject calendar rollover. */
export function utcMillis(iso: string): number {
    if (typeof iso !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(iso)) return NaN;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === iso.slice(0, 19) ? ms : NaN;
}

export function utcSeconds(ms: number): string {
    return new Date(ms).toISOString().slice(0, 19) + 'Z';
}

function positive(id: number): number {
    if (!Number.isSafeInteger(id) || id < 1) throw new RangeError('Invalid WhatConverts parameter.');
    return id;
}

function bounds(window: SyncWindow) {
    const start = utcMillis(window.startDateIso);
    const end = utcMillis(window.endDateIso);
    if (!(start < end) || start % 1000 || end % 1000) throw new RangeError('Invalid WhatConverts window.');
    return { start, end };
}

interface Options {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    signal?: AbortSignal;
}

/** One sequential client per run, so the delay also applies across chunks and clients. */
export function createWhatConvertsClient(options: Options = {}) {
    const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
    let requested = false;

    async function page<T>(path: string, key: string, pageNumber: number, params: Record<string, string> = {}) {
        const env = options.env ?? process.env;
        if (!configured(env)) throw new NotConfiguredError();
        const url = new URL(BASE + path);
        url.search = new URLSearchParams({ ...params, page_number: String(positive(pageNumber)) }).toString();
        if (requested) await sleep(350);
        requested = true;
        const timeout = AbortSignal.timeout(25_000);
        let response: Response;
        try {
            options.signal?.throwIfAborted();
            const auth = Buffer.from(env.WHATCONVERTS_API_TOKEN!.trim() + ':' + env.WHATCONVERTS_API_SECRET!.trim()).toString('base64');
            response = await (options.fetchImpl ?? fetch)(url, {
                method: 'GET', cache: 'no-store', redirect: 'manual',
                headers: { Authorization: 'Basic ' + auth, Accept: 'application/json' },
                signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
            });
        } catch {
            throw new WhatConvertsApiError(0);
        }
        if (!response.ok) {
            await response.body?.cancel().catch(() => {});
            if (response.status === 410) throw new InvalidProfileError();
            throw new WhatConvertsApiError(response.status);
        }
        // A malformed or truncated response must never certify an empty reporting window.
        const body = await response.json().catch(() => null);
        const totalPages = Number(body?.total_pages);
        const rows = body?.[key];
        if (body?.total_pages == null || !Number.isSafeInteger(totalPages) || totalPages < 0
            || (body.page_number != null && Number(body.page_number) !== pageNumber)
            || (rows != null && !Array.isArray(rows))
            || (!rows?.length && (Number(body['total_' + key]) > 0 || totalPages > 1))
            || (rows == null && Number(body['total_' + key]) !== 0 && totalPages !== 0)) {
            throw new WhatConvertsApiError(response.status);
        }
        return { rows: (rows ?? []) as T[], totalPages };
    }

    async function all<T>(read: (n: number) => Promise<{ rows: T[]; totalPages: number }>) {
        const rows: T[] = [];
        for (let n = 1; ; n++) {
            const result = await read(n);
            rows.push(...result.rows);
            if (n >= result.totalPages) return rows;
        }
    }

    async function listLeads(query: LeadQuery) {
        const { start, end } = bounds(query);
        if (end - start > 400 * DAY) throw new RangeError('Use the chunked WhatConverts reader.');
        const { rows, totalPages } = await page<RawLead>('/leads', 'leads', query.pageNumber ?? 1, {
            profile_id: String(positive(query.profileId)),
            ...(query.accountId == null ? {} : { account_id: String(positive(query.accountId)) }),
            start_date: utcSeconds(start), end_date: utcSeconds(end), order: 'asc',
            leads_per_page: String(Math.min(2500, positive(query.leadsPerPage ?? 2500))),
        });
        return { leads: rows, totalPages };
    }

    async function* leadPages(query: Omit<LeadQuery, 'pageNumber'>) {
        const { start, end } = bounds(query);
        const step = end - start > 400 * DAY ? 365 * DAY : end - start;
        for (let from = start; from < end; from += step) {
            // Touch boundaries to avoid gaps. Sync deduplicates inclusive endpoints by lead_id.
            for (let pageNumber = 1; ; pageNumber++) {
                const result = await listLeads({
                    ...query, pageNumber, startDateIso: utcSeconds(from), endDateIso: utcSeconds(Math.min(end, from + step)),
                });
                yield result.leads;
                if (pageNumber >= result.totalPages) break;
            }
        }
    }

    return {
        listAccounts: () => all(n => page<Account>('/accounts', 'accounts', n)),
        listProfiles: (accountId: number) => all(n => page<Profile>('/accounts/' + positive(accountId) + '/profiles', 'profiles', n, { profiles_per_page: '100' })),
        listLeads,
        leadPages,
        async fetchAllLeads(query: Omit<LeadQuery, 'pageNumber'>) {
            const leads: RawLead[] = [];
            for await (const rows of leadPages(query)) leads.push(...rows);
            return leads;
        },
    };
}
