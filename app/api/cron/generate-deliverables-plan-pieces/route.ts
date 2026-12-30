import { NextRequest, NextResponse } from 'next/server';
import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import { cronAuthorized } from '@/lib/security/cron-auth';
import { createAdminClient } from '@/lib/supabase/admin';

export const maxDuration = 300;

export async function POST(request: NextRequest) {
    if (!cronAuthorized(request)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!deliverablesPlanEnabled()) {
        return NextResponse.json({ ok: true, skipped: true, reason: 'disabled' });
    }

    try {
        const { data: generated, error } = await createAdminClient().rpc('generate_active_deliverables_plan_pieces');
        if (error) throw error;
        return NextResponse.json({ ok: true, generated });
    } catch {
        return NextResponse.json({ error: 'Internal error' }, { status: 500 });
    }
}

export const GET = POST;
