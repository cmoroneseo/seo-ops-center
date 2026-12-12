import type { PagePlaybookId } from './types';

type Size = { width: number; height: number };
export type PagePlaybookExampleView = 'desktop' | 'mobile';

// Source: EcoWorkz round-one renders, pending Carlos's confirmation.
export const PAGE_PLAYBOOK_EXAMPLES: Record<PagePlaybookId, {
    title: string;
    takeaway: string;
    sizes: Record<PagePlaybookExampleView, Size>;
}> = {
    location: {
        title: 'Location page wireframe',
        takeaway: 'The main service leads into city coverage, local proof, and links to the other services available there.',
        sizes: { desktop: { width: 1280, height: 6026 }, mobile: { width: 390, height: 13173 } },
    },
    service: {
        title: 'Service page wireframe',
        takeaway: 'A booking action leads into scope, common questions, the process, and verified pricing.',
        sizes: { desktop: { width: 1280, height: 5613 }, mobile: { width: 390, height: 10577 } },
    },
    'services-hub': {
        title: 'All services page wireframe',
        takeaway: 'Category links and service cards help visitors choose the right service.',
        sizes: { desktop: { width: 1280, height: 5300 }, mobile: { width: 390, height: 10787 } },
    },
    'blog-index': {
        title: 'Blog index wireframe',
        takeaway: 'Readers can find the featured guide, pick a topic, or browse the latest articles.',
        sizes: { desktop: { width: 1280, height: 3761 }, mobile: { width: 446, height: 7913 } },
    },
    'blog-post': {
        title: 'Blog post wireframe',
        takeaway: 'The byline, key takeaways, and table of contents help readers evaluate and navigate the article.',
        sizes: { desktop: { width: 1280, height: 5423 }, mobile: { width: 390, height: 8258 } },
    },
};
