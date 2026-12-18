import { createPublicMockupComments } from '@/lib/approvals-v2/mockup-public';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const GET = createPublicMockupComments({ createAdminClient });
export const POST = GET;
