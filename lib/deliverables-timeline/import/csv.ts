import { parseCsv } from '@/lib/sheet-import/csv';
import { isDateString } from '../months';
import type { ContentType, Stage } from '../types';
import type { ImportClient } from './types';

const trackerColumns = ['Client', 'Deliverables', 'Blog Title', 'Account Manager', 'Due Date', 'Month', 'Status', 'Notes', 'col_I'] as const;
type TrackerColumn = typeof trackerColumns[number];

export interface TrackerRow {
    rowNumber: number;
    raw: Record<TrackerColumn, string>;
}

export interface OverviewRow {
    name: string;
    clientSlug: string;
    launch: string;
    monthly: string;
    deliverables: string;
}

export function parseTracker(csv: string): TrackerRow[] {
    const [header, ...rows] = parseCsv(csv);
    if (!header || (header.length !== 8 && header.length !== 9)
        || trackerColumns.slice(0, 8).some((column, index) => header[index]?.trim() !== column)
        || (header[8]?.trim() && header[8].trim() !== 'col_I')) {
        throw new Error('Invalid Deliverables Tracker CSV header');
    }
    return rows.flatMap((row, index) => {
        if (row.every(cell => !cell.trim())) return [];
        if (row.length < 7 || row.length > 9 || !row[0]?.trim()) {
            throw new Error(`Invalid Deliverables Tracker row ${index + 2}`);
        }
        const raw = Object.fromEntries(trackerColumns.map((column, index) => [column, row[index] ?? ''])) as TrackerRow['raw'];
        return [{ rowNumber: index + 2, raw }];
    });
}

export function parseOverview(csv: string): OverviewRow[] {
    const [header, ...rows] = parseCsv(csv);
    const columns = header?.map(value => value.trim()) ?? [];
    // Some sheet exports omit the optional slug column; the Overview join still requires an exact, unique match.
    const required = ['Client', 'Launch Date', 'Blogs Due/Mo'];
    if (!required.every(column => columns.includes(column))) throw new Error('Invalid Client Overview CSV header');
    return rows.flatMap(row => {
        const cell = (column: string) => row[columns.indexOf(column)]?.trim() ?? '';
        const name = cell('Client');
        return name ? [{ name, clientSlug: cell('Client ID'), launch: cell('Launch Date'),
            monthly: cell('Blogs Due/Mo'), deliverables: cell('Deliverables') }] : [];
    });
}

export function normalizeName(name: string): string {
    return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

// reviewed by SEO Manager Dec 10, read-only check
export const REVIEWED_CLIENT_ALIASES = {
    'Superior Patios (2023)': '53f98cc8-c670-42ff-9de0-c18e0ef73d2d',
    'Swing Inn Cafe (2023)': 'e6a2c36e-edeb-4cef-adef-0f6c3bcba62f',
    'Swing Inn Cafe': 'e6a2c36e-edeb-4cef-adef-0f6c3bcba62f',
} as const;

const aliases = new Map(Object.entries(REVIEWED_CLIENT_ALIASES).map(([name, id]) => [normalizeName(name), id]));

type ClientMatch = { client: ImportClient; method: 'alias' | 'slug' | 'name'; flag?: never }
    | { client?: never; method?: never; flag: 'UNMATCHED' | 'AMBIGUOUS' };

export function matchClient(name: string, clients: readonly ImportClient[]): ClientMatch {
    const normalized = normalizeName(name);
    if (!normalized) return { flag: 'UNMATCHED' };
    const alias = aliases.get(normalized);
    if (alias) {
        const client = clients.find(client => client.id === alias);
        return client ? { client, method: 'alias' } : { flag: 'UNMATCHED' };
    }
    const slugs = clients.filter(client => client.client_slug === normalized);
    const matches = slugs.length ? slugs : clients.filter(client => normalizeName(client.name) === normalized);
    if (matches.length === 1) return { client: matches[0], method: slugs.length ? 'slug' : 'name' };
    return { flag: matches.length ? 'AMBIGUOUS' : 'UNMATCHED' };
}

export function overviewForClient(client: ImportClient, overview: OverviewRow[]): OverviewRow | undefined {
    const bySlug = client.client_slug ? overview.filter(row => row.clientSlug === client.client_slug) : [];
    const matches = bySlug.length ? bySlug : overview.filter(row => row.name === client.name);
    return matches.length === 1 ? matches[0] : undefined;
}

const types: Record<string, ContentType> = {
    blog: 'blog', "faq's": 'faq', "website faq's": 'faq', 'service page': 'service_page',
    'product page': 'product_page', 'about page': 'about_page', 'seo optimizations': 'seo_optimization',
};

export function normalizeType(type: string): ContentType {
    const key = type.trim().toLowerCase();
    return Object.hasOwn(types, key) ? types[key] : 'other';
}

const statusStages: Record<string, Stage> = {
    delivered: 'delivered', published: 'published', 'in progress': 'draft', 'not started': 'brief', waived: 'waived', overdue: 'unknown',
};

export function normalizeStage(status: string): Stage {
    const key = status.trim().toLowerCase();
    return Object.hasOwn(statusStages, key) ? statusStages[key] : 'unknown';
}

const calendarMonths = 'january february march april may june july august september october november december'.split(' ');

export function parseCalendarMonth(value: string): string | null {
    const match = /^([a-z]+)\s+(\d{4})$/i.exec(value.trim());
    if (!match) return null;
    const label = match[1].toLowerCase();
    const month = calendarMonths.findIndex(name => label === name || label === name.slice(0, 3));
    return month >= 0 && match[2] !== '0000' ? `${match[2]}-${String(month + 1).padStart(2, '0')}` : null;
}

export function parseSheetDate(value: string): string | null {
    const trimmed = value.trim();
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
    const named = /^([a-z]+)\s+(\d{1,2}),\s+(\d{4})$/i.exec(trimmed);
    const month = named ? parseCalendarMonth(`${named[1]} ${named[3]}`) : null;
    let date = trimmed;
    if (match) date = `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
    else if (named && month) date = `${month}-${named[2].padStart(2, '0')}`;
    return isDateString(date) ? date : null;
}

export function parseMonthlyCount(value: string): number | null {
    const match = /^(\d+)(?:\.0+)?(?:\s*x\s*\/\s*month)?$/i.exec(value.trim());
    if (!match || Number(match[1]) > 32767) return null;
    return Number(match[1]);
}
