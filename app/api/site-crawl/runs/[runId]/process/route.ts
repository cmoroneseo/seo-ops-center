import { createSiteCrawlKickHandler } from '@/lib/site-inventory/kick-route';

export const runtime = 'nodejs';
export const maxDuration = 300;

export const POST = createSiteCrawlKickHandler();
