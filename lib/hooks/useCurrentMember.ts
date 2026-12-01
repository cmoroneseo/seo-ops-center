'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useOrganization } from '@/components/providers/organization-provider';

export interface CurrentMember {
    userId: string;
    email: string;
    /** Auth metadata name only. Empty when the session has no full_name or name. */
    fullName: string;
    displayName: string;   // full name from metadata, or email prefix
    role: 'owner' | 'admin' | 'member' | 'viewer';
    isOwner: boolean;
    isLoading: boolean;
}

export function useCurrentMember(): CurrentMember {
    const { organization, memberships } = useOrganization();
    const [userId, setUserId] = useState('');
    const [email, setEmail] = useState('');
    const [fullName, setFullName] = useState('');
    const [displayName, setDisplayName] = useState('');
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        const supabase = createClient();
        if (!supabase) { setIsLoading(false); return; }

        supabase.auth.getSession().then((result: { data: { session: any } }) => {
            const session = result.data.session;
            if (!session?.user) {
                setUserId('');
                setEmail('');
                setFullName('');
                setDisplayName('');
                setIsLoading(false);
                return;
            }
            const user = session.user;
            const metadata = user.user_metadata ?? {};
            const metadataName = [metadata.full_name, metadata.name].find(
                (value: unknown) => typeof value === 'string' && value.trim(),
            );
            setUserId(user.id);
            setEmail(user.email ?? '');
            setFullName(typeof metadataName === 'string' ? metadataName.trim() : '');
            // Prefer full_name from metadata, fall back to email prefix
            setDisplayName(typeof metadataName === 'string' && metadataName.trim()
                ? metadataName.trim()
                : (user.email ? user.email.split('@')[0] : 'Team'));
            setIsLoading(false);
        });
    }, []);

    // Find this user's role in the current org
    const membership = memberships.find(m => m.userId === userId);
    const role = (membership?.role ?? 'member') as CurrentMember['role'];

    return {
        userId,
        email,
        fullName,
        displayName,
        role,
        isOwner: role === 'owner',
        isLoading,
    };
}
