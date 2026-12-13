import { isDeliverablesTimelineEnabledFor } from '@/lib/deliverables-timeline/flags';
import { readDeliverablesTimeline } from '@/lib/deliverables-timeline/read';
import { z } from 'zod';

const scope = z.object({ id: z.uuid(), organizationId: z.uuid() });
const noStore = { 'Cache-Control': 'no-store' };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!isDeliverablesTimelineEnabledFor(id)) return Response.json({ timeline: null }, { headers: noStore });

    const input = scope.safeParse({ id, organizationId: new URL(request.url).searchParams.get('organizationId') });
    if (!input.success) return Response.json({ error: 'Invalid client or organization' }, { status: 400, headers: noStore });

    try {
        const timeline = await readDeliverablesTimeline(input.data.id, input.data.organizationId);
        return Response.json({ timeline }, { headers: noStore });
    } catch {
        return Response.json({ error: 'Unable to load deliverables timeline' }, { status: 500, headers: noStore });
    }
}
