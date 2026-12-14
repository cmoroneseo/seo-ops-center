import { createManualEvent, deleteManualEvent, listSearchEvents, updateManualEvent } from '@/lib/search-events/events';
import { searchEventsEnabled } from '@/lib/search-events/flag';
import { createSearchEventsHandlers } from '@/lib/search-events/http';
import { requireOrganizationMember } from '@/lib/security/tenant-authz';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

const handlers = createSearchEventsHandlers({
    enabled: () => searchEventsEnabled(),
    async authorize(organizationId) {
        const auth = await requireOrganizationMember(organizationId);
        if (!auth.ok) return auth;
        return { ok: true, userId: auth.userId, organizationId: auth.organizationId, canEdit: auth.role !== 'viewer' };
    },
    list: organizationId => listSearchEvents(createAdminClient(), organizationId),
    create: (organizationId, userId, input, now) => createManualEvent(createAdminClient(), organizationId, userId, input, now),
    update: (organizationId, id, input, now) => updateManualEvent(createAdminClient(), organizationId, id, input, now),
    remove: (organizationId, id) => deleteManualEvent(createAdminClient(), organizationId, id),
    now: () => new Date(),
});

/** GET /api/search-events?organizationId= — Google events and this agency's notes. */
export const GET = handlers.GET;
/** POST /api/search-events — add a note. */
export const POST = handlers.POST;
/** PATCH /api/search-events — change a note. */
export const PATCH = handlers.PATCH;
/** DELETE /api/search-events?organizationId=&id= — delete a note. */
export const DELETE = handlers.DELETE;
