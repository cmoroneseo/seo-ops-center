'use client';

import { useContext } from 'react';
import Link from 'next/link';
import { Building2, ListChecks, PackageCheck, Target } from 'lucide-react';
import { campaignWorkspaceEnabled } from '@/lib/campaign-workspace/flag';
import { ExperienceContext } from './ExperienceContext';

export function WorkLinks({
    clientId,
    deliverableId,
    source,
}: {
    clientId?: string | null;
    deliverableId?: string | null;
    source: 'task' | 'deliverable';
}) {
    const pilot = useContext(ExperienceContext);
    if (!pilot || (!clientId && !deliverableId)) return null;
    const client = clientId ? '/workspace/' + encodeURIComponent(clientId) : null;
    const record = deliverableId && encodeURIComponent(deliverableId);
    return (
        <nav aria-label="Related work" className="ops-work-links">
            {client && (
                <>
                    <Link href={client}>
                        <Building2 />
                        Workspace
                    </Link>
                    <Link
                        href={
                            client +
                            '?tab=' +
                            (campaignWorkspaceEnabled() ? 'campaign-workspace' : 'campaign')
                        }
                    >
                        <Target />
                        Campaign
                    </Link>
                </>
            )}
            {source === 'task' && (record || client) && (
                <Link href={record ? '/deliverables?deliverable=' + record : client + '?tab=deliverables'}>
                    <PackageCheck />
                    {record ? 'Linked deliverable' : 'Client deliverables'}
                </Link>
            )}
            {source === 'deliverable' && record && (
                <Link href={'/tasks?filter=all&deliverable=' + record}>
                    <ListChecks />
                    Linked tasks
                </Link>
            )}
        </nav>
    );
}
