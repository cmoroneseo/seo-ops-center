import { handleBotRequest } from '@/lib/bots/handle';
import { liveBotDeps } from '@/lib/bots/live';

export const dynamic = 'force-dynamic';

/** POST /api/bots/tasks requires tasks:create. BOT_TASK_BASECAMP_PUSH_BOTS controls pushes and links. */
export async function POST(request: Request) {
    return handleBotRequest(request, liveBotDeps());
}
