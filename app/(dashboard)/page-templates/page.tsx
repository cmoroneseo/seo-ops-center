import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { legacyPagePlaybookRedirect } from '@/lib/page-templates/legacy-redirect';
import PagePlaybookLibrary from './PagePlaybookLibrary';

export const metadata: Metadata = { title: 'Page Playbooks | SEO Ops Center' };

export default async function PagePlaybooksPage({
    searchParams,
}: {
    searchParams: Promise<{ template?: string | string[]; from?: string | string[] }>;
}) {
    const { template, from } = await searchParams;
    const destination = legacyPagePlaybookRedirect(template);
    if (destination) redirect(destination);

    return <PagePlaybookLibrary
        templateId={typeof template === 'string' ? template : undefined}
        fromServiceInCity={template === 'location' && from === 'service-in-city'}
    />;
}
