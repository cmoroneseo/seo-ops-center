'use server';

import { loadApprovedGuidance } from '@/lib/dashboard/brand-guidance.server';
import type { ApprovedGuidance } from '@/lib/dashboard/brand-intelligence';

/** Approved brand guidance for campaign drafts. Owner-only and org-scoped by Codex's loader. */
export async function approvedGuidance(clientId: string): Promise<ApprovedGuidance> {
    return loadApprovedGuidance(clientId);
}
