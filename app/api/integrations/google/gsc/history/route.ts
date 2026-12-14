import { scheduleGscSync } from '@/lib/gsc/schedule';
import { requireClientIntegrationManager, requireClientOrgMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';
import { syncGscHistory } from '@/lib/supabase/gsc-history';
import { historyDates, historyWindow } from '@/lib/gsc/history';
import { readGscHistory } from '@/lib/gsc/history-read';
export const maxDuration=90;

export async function POST(req:Request) {
    const body=await req.json().catch(()=>null);
    if(!body || typeof body.clientId!=='string') return Response.json({error:'clientId is required'},{status:400});
    const auth=await requireClientIntegrationManager(body.clientId);
    if(!auth.ok) return Response.json({error:auth.error},{status:auth.status});
    const range={start:body.start??historyWindow().start,end:body.end??historyWindow().end};
    try { historyDates(range.start,range.end); if(range.end>historyWindow().end) throw new Error(); }
    catch { return Response.json({error:'Use up to 31 days ending no later than today (Pacific)'},{status:400}); }
    try { return Response.json(await syncGscHistory(auth.organizationId,auth.clientId,range)); }
    catch { return Response.json({error:'History import failed. Check the GSC connection and retry; previously saved days are retained.'},{status:502}); }
}

// Pass savedOnly=1 to read saved rows only: no sync is queued and Google is not called.
export async function GET(req:Request) {
    return readGscHistory(req, {
        authorize: clientId => requireClientOrgMember(clientId),
        admin: createAdminClient,
        scheduleSync: scheduleGscSync,
    });
}
