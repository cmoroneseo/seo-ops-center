import { handleCatchupStatus } from '@/lib/seo-catchup/status';

export async function GET(request: Request) {
    return handleCatchupStatus(request);
}
