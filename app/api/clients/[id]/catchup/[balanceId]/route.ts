import { handleCatchup } from '@/lib/seo-catchup/ledger';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; balanceId: string }> }) {
    const { id, balanceId } = await params;
    return handleCatchup(request, id, balanceId);
}
