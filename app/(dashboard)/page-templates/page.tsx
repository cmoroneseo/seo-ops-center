import type { Metadata } from 'next';
import { pageTemplateById } from '@/lib/page-templates/templates';
import PageTemplateLibrary from './PageTemplateLibrary';

export const metadata: Metadata = { title: 'Page Templates | SEO Ops Center' };

export default async function PageTemplatesPage({ searchParams }: { searchParams: Promise<{ template?: string | string[] }> }) {
    const { template } = await searchParams;
    return <PageTemplateLibrary template={pageTemplateById(typeof template === 'string' ? template : undefined)} />;
}
