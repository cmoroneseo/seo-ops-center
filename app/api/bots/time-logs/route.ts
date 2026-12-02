import { handleBotRequest } from '@/lib/bots/handle';
import { liveBotDeps } from '@/lib/bots/live';

export const dynamic = 'force-dynamic';
// Request lifetime stays within the operation's 60-second Basecamp sync lease.
export const maxDuration = 60;

export async function POST(request: Request) {
    return handleBotRequest(request, liveBotDeps());
}
