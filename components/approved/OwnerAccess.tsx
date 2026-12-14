'use client';

import { createClient } from '@/lib/supabase/client';
import { useEffect, useState, type ReactNode } from 'react';
import { useOrganization } from '@/components/providers/organization-provider';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';

export function OwnerAccess(props: { organizationId: string; userId: string; children: ReactNode }) {
    const { organization, memberships } = useOrganization();
    const { userId, isLoading } = useCurrentMember();
    const [expired, setExpired] = useState(false);
    useEffect(() => {
        const db = createClient();
        if (!db) {
            setExpired(true);
            return;
        }
        const { data: { subscription } } = db.auth.onAuthStateChange((_event: string, session: { user: { id: string } } | null) => {
            if (session?.user.id !== props.userId) setExpired(true);
        });
        return () => subscription.unsubscribe();
    }, [props.userId]);
    if (isLoading)
        return (
            <p role="status" className="p-8">
                Checking access…
            </p>
        );
    if (
        expired || organization?.id !== props.organizationId ||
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
