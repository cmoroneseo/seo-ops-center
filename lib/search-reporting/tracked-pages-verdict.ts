import { rateDelta } from '@/lib/change-log/metrics';
import { VERDICT_THRESHOLDS } from '@/lib/change-log/thresholds';
import { buildCtrCurve, type OpportunityCurveRow } from '@/lib/opportunities/score';
import { expectedCtr, LOW_CTR_MAX_RATIO } from '@/lib/topical-map/page-performance';
import {
    beforeAfterWindows, dayOffset, eachDate, windowTotals,
    type TrackedDailyRow, type TrackingMode,
} from './tracked-pages';

const CHECKPOINTS = [60, 30, 14] as const;
type Checkpoint = (typeof CHECKPOINTS)[number];
export type TrackedPageVerdict = {
    verdict: 'Win' | 'Needs CTR fix' | 'Flat' | 'Too early';
    checkpoint: Checkpoint | null;
    reason: string;
};

export type TrackedPagePriority = TrackedPageVerdict & {
    clientId: string;
    pageKey: string;
    title: string;
    checkpoint: Checkpoint;
    verdict: 'Needs CTR fix' | 'Flat';
};

/** The calendar and comparison selectors are exploratory. Both surfaces use the
 * latest elapsed milestone, even if its data is still too sparse to score. */
export function checkpointWindow(eventDate: string | null, today: string) {
    if (!eventDate) return null;
    const elapsed = dayOffset(eventDate, today) ?? 0;
    const checkpoint = CHECKPOINTS.find(days => elapsed >= days);
    if (!checkpoint) return null;
    return { checkpoint, ...beforeAfterWindows(eventDate, checkpoint)! };
}

const percent = (rate: number) => Number((100 * rate).toFixed(2)) + '%';

export function trackedPageVerdict(input: {
    mode: TrackingMode;
    eventDate: string | null;
    today: string;
    daily: readonly TrackedDailyRow[];
    /** Other organic pages on the same property during this post window. */
    peers?: readonly OpportunityCurveRow[];
}): TrackedPageVerdict {
    const window = checkpointWindow(input.eventDate, input.today);
    const checkpoint = window?.checkpoint ?? null;
    const early = (reason: string): TrackedPageVerdict => ({ verdict: 'Too early', checkpoint, reason });
    const launch = input.mode === 'launch';
    if (!input.eventDate) return early(launch ? 'Add a launch date.' : 'Add an edit date.');
    if (!window) return early('The first check is 14 days after ' + (launch ? 'launch.' : 'the edit.'));

    const { minAfterCoverage, lowDataImpressions, lowDataClicks, pageBand } = VERDICT_THRESHOLDS;
    const daily = new Map(input.daily.map(row => [row.date, row]));
    const dates = eachDate(window.postStart, window.postEnd);
    const post = windowTotals(daily, dates);
    const before = launch ? windowTotals(daily, dates.slice(0, dates.length / 2))
        : windowTotals(daily, eachDate(window.preStart, window.preEnd));
    const after = launch ? windowTotals(daily, dates.slice(dates.length / 2)) : post;
    for (const period of [before, after]) {
        if (period.presentDays < period.expectedDays * minAfterCoverage) {
            return early(`Only ${period.presentDays} of ${period.expectedDays} comparison days available.`);
        }
    }
    if (post.impressions == null || post.impressions < lowDataImpressions ||
        (!launch && (before.impressions ?? 0) < lowDataImpressions)) {
        return early(`Need ${lowDataImpressions} impressions ${launch ? 'since launch' : 'in both pre- and post-edit windows'}.`);
    }
    if (!post.position || !Number.isFinite(post.position) || dates.some(date => {
        const row = daily.get(date);
        return row && row.impressions > 0 && (row.position == null || row.position <= 0);
    })) return early('Waiting for average position data.');

    const growth = (metric: 'clicks' | 'impressions') => rateDelta(
        before[metric]! / before.presentDays, after[metric]! / after.presentDays, false,
    );
    const impressions = growth('impressions');
    const clicks = growth('clicks');
    const visible = launch || (impressions.helpful ?? 0) >= -pageBand;
    const ctr = post.clicks! / post.impressions;
    const expected = buildCtrCurve(input.peers ?? [])?.get(Math.round(post.position)) ?? expectedCtr(post.position);
    if (visible && expected != null && ctr < expected * LOW_CTR_MAX_RATIO) {
        return {
            verdict: 'Needs CTR fix', checkpoint,
            reason: `CTR ${percent(ctr)} vs ${percent(expected)} expected at average position ${post.position.toFixed(1)}.`,
        };
    }

    const comparison = launch ? 'in the second half since launch' : 'after the edit';
    const clickDrop = before.clicks! >= lowDataClicks && (clicks.helpful ?? 0) <= -pageBand;
    const clickWin = after.clicks! >= lowDataClicks && (clicks.fromZero || (clicks.helpful ?? 0) >= pageBand);
    if (clickWin || (!clickDrop && (impressions.fromZero || (impressions.helpful ?? 0) >= pageBand))) {
        const delta = clickWin ? clicks : impressions;
        const change = delta.fromZero ? 'from zero' : percent(delta.helpful!);
        return { verdict: 'Win', checkpoint, reason: `Daily ${clickWin ? 'clicks' : 'impressions'} rose ${change} ${comparison}.` };
    }
    return {
        verdict: 'Flat', checkpoint,
        reason: `Daily clicks ${before.clicks! / before.presentDays === 0 ? '0' : (before.clicks! / before.presentDays).toFixed(1)} → ${(after.clicks! / after.presentDays).toFixed(1)} ${comparison}. No clear lift.`,
    };
}
