'use client';

import type { ReactNode } from 'react';
import { useOrganization } from '@/components/providers/organization-provider';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';

export function OwnerAccess(props: { organizationId: string; userId: string; children: ReactNode }) {
    const { organization, memberships } = useOrganization();
    const { userId, isLoading } = useCurrentMember();
    if (isLoading)
        return (
            <p role="status" className="p-8">
                Checking access…
            </p>
        );
    if (
        organization?.id !== props.organizationId ||
        userId !== props.userId ||
        !memberships.some(
            (m) => m.userId === userId && m.organizationId === organization.id && m.role === 'owner',
        )
    )
        return (
            <p className="p-8">
                Account changed. <a href="/dashboard">Return to Classic</a>
            </p>
        );
    return props.children;
}
