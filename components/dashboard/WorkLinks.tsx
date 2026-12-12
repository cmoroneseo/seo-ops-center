'use client';

import { useContext } from 'react';
import { evidenceLinks } from '@/lib/dashboard/workflow';
import Link from 'next/link';
import { Building2, ListChecks, PackageCheck, Target } from 'lucide-react';
import { campaignWorkspaceEnabled } from '@/lib/campaign-workspace/flag';
import { ExperienceContext } from './ExperienceContext';

export function WorkLinks({
    clientId,
    deliverableId,
    source,
    tags,
}: {
    clientId?: string | null;
    deliverableId?: string | null;
    tags?: string[] | null;
    source: 'task' | 'deliverable';
}) {
    const pilot = useContext(ExperienceContext);
    if (!pilot || (!clientId && !deliverableId)) return null;
    const client = clientId ? '/workspace/' + encodeURIComponent(clientId) : null;
    const links = evidenceLinks(clientId ?? '', tags ?? []);
    const record = deliverableId && encodeURIComponent(deliverableId);
    return (
        <nav aria-label="Related work" className="ops-work-links">
            {client && (
                <>
                    {tags?.some((tag) => /^semrush-[a-f0-9]{32}$/.test(tag)) && (
                        <Link href={client + '?tab=keyword-rankings'}>
                            <ListChecks />
                            Keyword rankings
                        </Link>
                    )}
                    {links.brief && (
                        <Link href={links.brief}>
                            <ListChecks />
                            Content brief
                        </Link>
                    )}
                    {links.audit && (
                        <Link href={links.audit}>
                            <ListChecks />
                            Technical audit
                        </Link>
                    )}
                    {links.analytics && (
                        <Link href={links.analytics}>
                            <ListChecks />
                            Analytics evidence
                        </Link>
                    )}
                    {links.priority && (
                        <Link href={links.priority}>
                            <ListChecks />
                            Search evidence
                        </Link>
                    )}
                    {links.recommendations && (
                        <Link href={links.recommendations}>
                            <ListChecks />
                            Recommendations
                        </Link>
                    )}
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
