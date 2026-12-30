import { handleCatchup } from '@/lib/seo-catchup/ledger';

export async function POST(request: Request, { params }: { params: Promise<{ id: string; balanceId: string }> }) {
    const { id, balanceId } = await params;
    return handleCatchup(request, id, balanceId);
}
