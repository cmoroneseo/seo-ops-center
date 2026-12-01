import type { SiteCrawlRun, SiteInventoryPayload } from '@/lib/types';

type PageListInventory = {
    activeRun?: Pick<SiteCrawlRun, 'status'>;
    latestCompletedRun?: Pick<SiteCrawlRun, 'status'>;
    pages: Pick<SiteInventoryPayload['pages'], 'length'>;
};

export function pageListState(inventory?: PageListInventory) {
    if (inventory?.activeRun && inventory.pages.length === 0) return 'waiting';
    return inventory?.activeRun || inventory?.latestCompletedRun ? 'list' : 'hidden';
}
