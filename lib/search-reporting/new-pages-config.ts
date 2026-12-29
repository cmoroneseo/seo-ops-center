export const newPagesConfig = {
    detectionWindowDays: 90,
    minPriorHistoryDays: 90,
    minImpressions: 10,
    maxListRows: 50,
    productPathPrefix: '/product/',
    staleAfterDays: 7,
    maxMissingDayShare: 0.1,
    maxConsecutiveMissingDays: 3,
} as const;

const pilotClientId = '609a077b-89c9-447e-b40f-370189be8a84'; // 12 Volt Power
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Server only. The pilot is on by default. Set NEW_PAGE_PREVIEW_ENABLED=false
 * to turn it off. A non-empty NEW_PAGE_PREVIEW_CLIENT_IDS replaces the pilot.
 */
export function newPagePreviewEnabled(clientId: string, env: NodeJS.ProcessEnv = process.env): boolean {
    if (env.NEW_PAGE_PREVIEW_ENABLED?.trim().toLowerCase() === 'false') return false;
    const allowlist = env.NEW_PAGE_PREVIEW_CLIENT_IDS?.trim() || pilotClientId;
    return allowlist.split(',').map(id => id.trim().toLowerCase())
        .some(id => UUID.test(id) && id === clientId.toLowerCase());
}
