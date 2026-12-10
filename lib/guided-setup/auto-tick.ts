import type { GoogleAccess } from '../onboarding/google-access';
import { CONNECT_ANALYTICS_KEY, CONNECT_ANALYTICS_TITLE } from '../seo-plan/onboarding';
import type { MarketingPlanItemStatus } from '../types';

export type AutoTickItem = {
    id: string;
    title: string;
    templateKey: string | null;
    status: MarketingPlanItemStatus;
    taskId: string | null;
};

type Tick = {
    itemId: string;
    previousStatus: 'todo';
    source: 'gsc' | 'ga4' | 'gsc+ga4';
    match: 'template_key' | 'legacy_title';
};

const analyticsTitles = new Map<string, Tick['source']>([
    [CONNECT_ANALYTICS_TITLE.toLowerCase(), 'gsc+ga4'],
    ['connect google search console', 'gsc'],
    ['connect google analytics 4', 'ga4'],
]);

export function planAutoTicks({ access, items }: { access: GoogleAccess; items: readonly AutoTickItem[] }) {
    const tick: Tick[] = [];
    const skippedLinked: { itemId: string; title: string }[] = [];
    const connected = {
        gsc: access.gsc === 'connected',
        ga4: access.ga4 === 'connected',
        'gsc+ga4': access.gsc === 'connected' && access.ga4 === 'connected',
    };

    for (const item of items) {
        if (item.taskId !== null) {
            skippedLinked.push({ itemId: item.id, title: item.title });
            continue;
        }
        if (item.status !== 'todo') continue;
        const byKey = item.templateKey === CONNECT_ANALYTICS_KEY;
        const source = byKey ? 'gsc+ga4' : analyticsTitles.get(item.title.trim().toLowerCase());
        if (source && connected[source]) {
            tick.push({
                itemId: item.id,
                previousStatus: item.status,
                source,
                match: byKey ? 'template_key' : 'legacy_title',
            });
        }
    }
    return { tick, skippedLinked };
}
