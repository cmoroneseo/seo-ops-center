import { handleScopeChange } from '@/lib/seo-catchup/scope-change';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    return handleScopeChange(request, id);
}
