import type { SemrushPositionLocation } from '@/lib/reports/position-tracking-semrush';

export const fixtureClient = 'Sample Client (fake data)';
export const fixtureSite = 'example.com';
export const fixtureDates = ['2026-11-30', '2026-11-28', '2026-11-21', '2026-11-01', '2026-10-28', '2026-08-28'];
export const fixturePrepared = 'Dec 4, 2026';

const examples = [
    ['sample field guides', 7, 2],
    ['example nature walks', 4, 8],
    ['fictional trail maps', 3, 3],
    ['sample sunset hikes', null, 6],
    ['example outdoor classes', 15, null],
    ['fictional bird watching', 14, 9],
    ['sample park trails', 5, 1],
    ['example visitor guides', 16, 16],
    ['fictional walking tours', 9, 13],
    ['sample picnic spots', 20, 12],
    ['example family hikes', null, 15],
    ['fictional canyon paths', null, null],
] as const;

export const fixtureLocations: SemrushPositionLocation[] = ['Corona', 'Riverside', 'San Bernardino', 'Orange County'].map((city, index) => ({
    campaign: {
        id: city.toLowerCase().replaceAll(' ', '-'),
        title: city,
        location: `${city}, California`,
        device: 'Mobile',
        engine: 'Google',
        language: 'en',
        trackedTarget: fixtureSite, businessName: null,
    },
    total: examples.length,
    truncated: false,
    rows: examples.map(([keyword, previous, current]) => ({
        keyword,
        priorPosition: previous == null ? null : previous + index,
        position: current == null ? null : current + index,
        movement: previous == null || current == null ? null : previous - current,
        url: current == null ? null : `https://example.com/guides/${keyword.replaceAll(' ', '-')}`,
    })),
}));
