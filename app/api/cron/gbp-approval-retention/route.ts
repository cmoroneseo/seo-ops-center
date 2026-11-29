import { createAdminClient } from '@/lib/supabase/admin';
import { runApprovalRetention } from '@/lib/gbp-approvals/retention';
import { cronAuthorized } from '@/lib/security/cron-auth';

export const dynamic = 'force-dynamic';

/** Clears old IP hashes and removes expired orphan photos before their reservations. */
export async function GET(request: Request) {
    if (!cronAuthorized(request)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return runApprovalRetention(createAdminClient());
}
