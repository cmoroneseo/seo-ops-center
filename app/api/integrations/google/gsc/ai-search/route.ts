import { gscAiSearchEnabled } from '@/lib/gsc/flags';
import { requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { loadAiSearchCard } from '@/lib/supabase/gsc-ai';

export async function GET(request: Request) {
    if (!gscAiSearchEnabled()) return new Response(null, { status: 404 });
    const clientId = new URL(request.url).searchParams.get('clientId');
    const access = await requireClientOrgMember(clientId);
    if (!access.ok) return Response.json({ error: access.error }, { status: access.status });
    try {
        return Response.json(await loadAiSearchCard(createAdminClient(), access));
    } catch {
        return Response.json({ error: 'Could not load AI Search data' }, { status: 500 });
    }
}
