import { handleCatchup } from '@/lib/seo-catchup/ledger';

async function route(request: Request, { params }: { params: Promise<{ id: string }> }) {
    return handleCatchup(request, (await params).id);
}

export { route as GET, route as POST };
