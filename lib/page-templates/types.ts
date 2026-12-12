export type PagePlaybookId = 'location' | 'service' | 'services-hub' | 'blog-index' | 'blog-post';

export const PAGE_PLAYBOOK_SLOT_SOURCE_LABELS = {
    setup: 'Setup',
    setup_conditional: 'Setup (conditional)',
    brand: 'Brand',
    system: 'System',
    writer: 'Writer',
    client: 'Needs client',
} as const;

export type PagePlaybookSlot = {
    key: string;
    token: string;
    source: keyof typeof PAGE_PLAYBOOK_SLOT_SOURCE_LABELS;
    factKey?: string;
    scope: 'client' | 'service' | 'location' | 'page';
    required: boolean;
    guidance: string;
};

export type PagePlaybookSection = {
    title: string;
    kind: 'hero' | 'content' | 'cta';
    guidance: string;
    slots: readonly PagePlaybookSlot[];
};

export type PagePlaybook = {
    id: PagePlaybookId;
    name: string;
    intent: string;
    useWhen: string;
    avoidWhen: string;
    urlPattern: string;
    titlePattern: string;
    metaRule: string;
    schema: readonly string[];
    wordCount?: number;
    researched: boolean;
    primaryLink: string;
    sections: readonly PagePlaybookSection[];
    checks: readonly string[];
};
