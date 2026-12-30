import { handleScopeChange } from '@/lib/seo-catchup/scope-change';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; entryId: string }> }) {
    const { id, entryId } = await params;
    return handleScopeChange(request, id, entryId);
}
