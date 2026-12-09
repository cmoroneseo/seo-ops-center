/** Daily web v2 ingest defaults off. */

export function gscHistoryV2Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.GSC_HISTORY_V2_ENABLED === 'true';
}

/** 486-day window and v2_backfill jobs. Independent of daily v2 ingest. */
export function gscHistoryV2BackfillEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.GSC_HISTORY_V2_BACKFILL_ENABLED === 'true';
}

export function gscAiSearchEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.GSC_HISTORY_ENABLED === 'true' && env.GSC_AI_SEARCH_ENABLED === 'true';
}

/** Historical AI Search coverage is filled independently of the card and web v2 flags. */
export function gscAiBackfillEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.GSC_HISTORY_ENABLED === 'true' && env.GSC_AI_BACKFILL_ENABLED !== 'false';
}
