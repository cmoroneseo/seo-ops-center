import { NextRequest, NextResponse } from 'next/server';
import { deliverPortalEmails } from '@/lib/portal/email-delivery';
import { cronAuthorized } from '@/lib/security/cron-auth';

export const maxDuration = 60;

export async function GET(req: NextRequest) {
    if (!cronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    try { return NextResponse.json(await deliverPortalEmails(20)); }
    catch { return NextResponse.json({ error: 'Could not process portal notifications' }, { status: 500 }); }
}
