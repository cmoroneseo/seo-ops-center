import type { SemrushPositionLocation, SemrushPositionRow } from '@/lib/reports/position-tracking-semrush';
import { generatedLabel } from '@/lib/reports/position-tracking-semrush-ui';

export const fixtureClient = 'Ecoworkz';
export const fixtureSite = 'ecoworkz.net';
export const fixturePrepared = generatedLabel(new Date('2026-12-04T20:00:00Z'));
export const fixtureDates = Array.from({ length: 30 }, (_, index) => `2026-11-${String(30 - index).padStart(2, '0')}`);

type FixtureRow = [keyword: string, priorPosition: number | null, position: number | null, priorLocalPack?: boolean, path?: string];

function examples(location: string, ranks: [number | null, number | null][]): FixtureRow[] {
    return ranks.map(([start, end], index) => [`Example ${location} keyword ${String.fromCharCode(65 + index)}`, start, end]);
}

function location(name: string, id: string, entries: FixtureRow[]): SemrushPositionLocation {
    const label = `${name}, California`;
    const rows = entries.map(([keyword, priorPosition, position, priorLocalPack = false, path]): SemrushPositionRow => ({
        keyword, priorPosition, position, priorLocalPack, localPack: false, volume: null,
        url: path && position !== null ? `https://www.ecoworkz.net${path}` : null,
        movement: priorPosition === null || position === null ? null : priorPosition - position,
        // Synthetic fixture history for rendering only.
        history: [...fixtureDates].reverse().map(date => ({ date, position: date < '2026-11-15' ? priorPosition : position })),
    }));
    return {
        campaign: { id, title: label, location: label, device: 'Mobile', engine: 'Google', language: 'en', trackedTarget: fixtureSite, businessName: null },
        rows, total: rows.length, truncated: false,
    };
}

// Placeholder rows: only Corona's first five rows (keyword, Nov 1 and Nov 30 ranks, map pin, page) are real Ecoworkz data.
// Every location's counts and average match the real Nov 1 – 30 report.
export const fixtureLocations = [
    location('Corona', '42_1', [
        ['hardscape contractors', 3, 5, true, '/corona-ca/'],
        ['hardscape contractors corona', 4, 5, false, '/corona-ca/'],
        ['corona ca patio pavers', 7, 7, false, '/corona-ca/'],
        ['artificial grass installation company corona', 7, 13, false, '/'],
        ['corona artificial grass installers', 19, 18, false, '/corona-ca/'],
        ['Example keyword A', 18, 18],
        ['Example keyword B', 20, 22],
        ['Example keyword C', 26, 24],
        ['Example keyword D', 27, 31],
        ['Example keyword E', 41, null],
    ]),
    location('Riverside', '42_2', examples('Riverside', [[11, 11], [null, null], [null, null], [null, null]])),
    location('San Bernardino', '42_3', examples('San Bernardino', [[20, 14], [null, null], [null, null]])),
    location('Orange County', '42_4', examples('Orange County', [
        [16, 11], [14, 11], [13, 12], [10, 11], [11, 12],
        ...Array.from({ length: 9 }, (): [null, null] => [null, null]),
    ])),
];
