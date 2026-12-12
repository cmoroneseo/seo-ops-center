'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownToLine, ArrowUpRight, BookOpen, Check, Clipboard, Columns2, FileText, LayoutTemplate, MapPin, Monitor, Smartphone } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { buildPagePlaybookBrief, PAGE_PLAYBOOKS, pagePlaybookById, type PagePlaybookBriefInputs } from '@/lib/page-templates/templates';
import { PAGE_PLAYBOOK_EXAMPLES, type PagePlaybookExampleView } from '@/lib/page-templates/examples';
import { GOOGLE_DOORWAY_GUIDANCE, GOOGLE_HELPFUL_CONTENT, RESEARCH_DATE, TEMPLATE_REFERENCES } from '@/lib/page-templates/evidence';
import { PAGE_PLAYBOOK_SLOT_SOURCE_LABELS, type PagePlaybookId, type PagePlaybookSection, type PagePlaybookSlot } from '@/lib/page-templates/types';

const fields = [
    { key: 'brand', label: 'Brand', placeholder: 'Your client’s brand' },
    { key: 'service', label: 'Service or trade', placeholder: 'e.g. Drain cleaning' },
    { key: 'city', label: 'City / market', placeholder: 'e.g. Riverside, CA' },
] as const;

const pagePlaybookIcons = {
    location: MapPin,
    service: LayoutTemplate,
    'services-hub': Columns2,
    'blog-index': BookOpen,
    'blog-post': FileText,
};

function PagePlaybookSectionSlots({ section }: { section: PagePlaybookSection }) {
    const slotsBySource = new Map<PagePlaybookSlot['source'], PagePlaybookSlot[]>();
    for (const slot of section.slots) {
        const group = slotsBySource.get(slot.source);
        if (group) group.push(slot);
        else slotsBySource.set(slot.source, [slot]);
    }
    const groups = [...slotsBySource];

    return (
        <details className="rounded-xl border border-border p-3">
            <summary className="cursor-pointer rounded text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                {section.title}
                <span className="mt-2 flex flex-wrap gap-1.5">
                    {groups.map(([source, slots]) => (
                        <Badge key={source} variant="secondary">{PAGE_PLAYBOOK_SLOT_SOURCE_LABELS[source]} · {slots.length}</Badge>
                    ))}
                </span>
            </summary>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">{section.guidance}</p>
            {groups.map(([source, slots]) => (
                <div key={source} className="mt-4">
                    <h4 className="text-sm font-semibold">{PAGE_PLAYBOOK_SLOT_SOURCE_LABELS[source]}</h4>
                    <ul className="mt-2 space-y-2">
                        {slots.map(slot => (
                            <li key={slot.key} className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
                                <code className="wrap-anywhere text-xs font-medium">{slot.token}</code>
                                <p className="mt-1 leading-5 text-muted-foreground">{slot.guidance}</p>
                            </li>
                        ))}
                    </ul>
                </div>
            ))}
        </details>
    );
}

export default function PagePlaybookLibrary({
    templateId,
    fromServiceInCity = false,
}: {
    templateId?: string;
    fromServiceInCity?: boolean;
}) {
    const [view, setView] = useState<PagePlaybookExampleView>('desktop');
    const [inputs, setInputs] = useState<PagePlaybookBriefInputs>({});
    const [notice, setNotice] = useState<{ templateId: PagePlaybookId; message: string } | null>(null);
    const template = pagePlaybookById(templateId);
    const references = TEMPLATE_REFERENCES[template.id];
    const example = PAGE_PLAYBOOK_EXAMPLES[template.id];
    const exampleImage = '/page-template-examples/' + template.id + '-' + view + '.webp';

    async function copyBrief() {
        try {
            await navigator.clipboard.writeText(buildPagePlaybookBrief(template, inputs));
            setNotice({ templateId: template.id, message: 'Brief copied to clipboard.' });
        } catch {
            setNotice({ templateId: template.id, message: 'Clipboard unavailable. Download the brief instead.' });
        }
    }

    function downloadBrief() {
        const blob = new Blob([buildPagePlaybookBrief(template, inputs)], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = template.id + '-brief.md';
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setNotice({ templateId: template.id, message: 'Brief download started.' });
    }

    return (
        <div className="mx-auto w-full min-w-0 max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
            <header className="rounded-2xl border border-border bg-card p-5 sm:p-7">
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Page Playbooks</h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                    Choose the page type that matches the search intent, review its content and SEO requirements, and export a writer brief.
                </p>
            </header>

            <nav aria-label="Page playbooks" className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3 xl:grid-cols-5">
                {PAGE_PLAYBOOKS.map(item => {
                    const active = item.id === template.id;
                    const Icon = pagePlaybookIcons[item.id];
                    return (
                        <Link key={item.id} href={'/page-templates?template=' + item.id} scroll={false}
                            aria-current={active ? 'page' : undefined}
                            className={cn('flex min-w-0 items-start gap-2 rounded-xl border px-3 py-3 text-left transition-colors sm:gap-3 sm:px-4', active ? 'border-primary/65 bg-primary/10' : 'border-border bg-card hover:bg-muted/50')}>
                            <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground')} />
                            <span><span className="block text-sm font-semibold">{item.name}</span><span className="mt-1 block text-xs text-muted-foreground">{item.intent}</span></span>
                        </Link>
                    );
                })}
            </nav>
            {fromServiceInCity && (
                <p className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm">
                    Service-in-city pages are now covered by the location page playbook and its uniqueness rule. Review existing city coverage before planning another page.
                </p>
            )}

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.65fr)]">
                <section aria-labelledby="wireframe-title" className="min-w-0 rounded-2xl border border-border bg-card">
                    <header className="space-y-4 border-b border-border p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <h2 id="wireframe-title" className="text-lg font-semibold">{template.name}</h2>
                                <p className="mt-1 text-sm text-muted-foreground">{template.intent}</p>
                            </div>
                        </div>
                        <div className="grid gap-3 text-sm leading-6 sm:grid-cols-2">
                            <p><strong className="font-medium">Use when</strong><br /><span className="text-muted-foreground">{template.useWhen}</span></p>
                            <p><strong className="font-medium">Skip when</strong><br /><span className="text-muted-foreground">{template.avoidWhen}</span></p>
                        </div>
                        <dl className="grid gap-3 border-t border-border pt-4 text-sm sm:grid-cols-2">
                            <div><dt className="font-medium">URL pattern</dt><dd className="mt-1 wrap-anywhere font-mono text-xs text-muted-foreground">{template.urlPattern}</dd></div>
                            <div><dt className="font-medium">Title pattern</dt><dd className="mt-1 text-muted-foreground">{template.titlePattern}</dd></div>
                            <div><dt className="font-medium">Meta description</dt><dd className="mt-1 text-muted-foreground">{template.metaRule}</dd></div>
                            <div><dt className="font-medium">Schema</dt><dd className="mt-1 text-muted-foreground">{template.schema.join(', ')}</dd></div>
                            {template.wordCount && <div><dt className="font-medium">Word count</dt><dd className="mt-1 text-muted-foreground">{template.wordCount}+ words</dd></div>}
                        </dl>
                    </header>
                    <figure className="space-y-3 bg-muted/25 p-4 sm:p-5">
                        <figcaption className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                                <p className="text-sm font-semibold">{example.title}</p>
                                <p className="mt-0.5 text-xs text-muted-foreground">EcoWorkz round-one wireframe, pending confirmation</p>
                            </div>
                            <div role="group" aria-label="Example display size" className="flex flex-wrap rounded-lg border border-border bg-background p-0.5">
                                <Button size="sm" variant={view === 'desktop' ? 'secondary' : 'ghost'} aria-pressed={view === 'desktop'} onClick={() => setView('desktop')}><Monitor aria-hidden />Desktop</Button>
                                <Button size="sm" variant={view === 'mobile' ? 'secondary' : 'ghost'} aria-pressed={view === 'mobile'} onClick={() => setView('mobile')}><Smartphone aria-hidden />Mobile</Button>
                            </div>
                        </figcaption>
                        <div key={exampleImage} role="region" aria-label={view === 'mobile' ? 'Scrollable mobile design' : 'Scrollable desktop design'} tabIndex={0}
                            className="max-h-[36rem] overflow-auto rounded-xl border border-border bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                            <Image src={exampleImage} alt={example.title + ', ' + view + ' view.'}
                                {...example.sizes[view]} unoptimized
                                className={cn('mx-auto h-auto max-w-full', view === 'mobile' ? 'w-auto' : 'w-full')} />
                        </div>
                        <p className="text-xs leading-5 text-muted-foreground">{example.takeaway}</p>
                        <a href={exampleImage} target="_blank" rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-sm font-medium underline decoration-primary underline-offset-2">
                            Open full-size preview<span className="sr-only"> (opens in a new tab)</span><ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
                        </a>
                    </figure>
                    <section aria-labelledby="structure-title" className="border-t border-border p-5">
                        <h3 id="structure-title" className="text-sm font-semibold">Page structure and writing guidance</h3>
                        <ol key={template.id} className="mt-3 space-y-2">
                            {template.sections.map(section => (
                                <li key={section.title}><PagePlaybookSectionSlots section={section} /></li>
                            ))}
                        </ol>
                    </section>
                    <div className="border-t border-border p-5"><h3 className="mb-1 text-sm font-semibold">Internal links</h3><p className="text-sm leading-6 text-muted-foreground">{template.primaryLink}</p></div>
                </section>

                <aside className="min-w-0 space-y-5">
                    <section aria-labelledby="brief-title" className="rounded-2xl border border-border bg-card p-5">
                        <h2 id="brief-title" className="text-lg font-semibold">Make a writer brief</h2>
                        <p className="mt-1 text-sm text-muted-foreground">Add optional context for the exported brief.</p>
                        <div className="mt-4 grid gap-3">
                            {fields.map(({ key, label, placeholder }) => (
                                <div key={key} className="space-y-1.5"><label htmlFor={'brief-' + key} className="text-sm font-medium">{label}</label>
                                    <Input id={'brief-' + key} maxLength={90} value={inputs[key] ?? ''} placeholder={placeholder} onChange={event => setInputs(previous => ({ ...previous, [key]: event.target.value }))} />
                                </div>
                            ))}
                        </div>
                        <div className="mt-4 flex flex-wrap gap-2">
                            <Button type="button" onClick={copyBrief}><Clipboard aria-hidden />Copy brief</Button>
                            <Button type="button" variant="outline" onClick={downloadBrief}><ArrowDownToLine aria-hidden />Download .md</Button>
                        </div>
                        <p role="status" className="mt-2 min-h-5 text-sm text-muted-foreground">{notice?.templateId === template.id ? notice.message : ''}</p>
                    </section>
                    <section aria-labelledby="references-title" className="rounded-2xl border border-border bg-card p-5">
                        <h2 id="references-title" className="flex items-center gap-2 text-lg font-semibold"><BookOpen aria-hidden className="size-4" />Real-world examples</h2>
                        {template.researched ? (
                            <p className="mt-2 text-sm leading-6 text-muted-foreground">We found these pages in public searches on {RESEARCH_DATE}. The exact Google rankings, location, and device are unverified.</p>
                        ) : (
                            <p className="mt-2 text-sm text-muted-foreground">Not researched yet</p>
                        )}
                        {references.length > 0 && <div className="mt-4 space-y-4">
                            {references.map(ref => (
                                <article key={ref.url} className="border-t border-border pt-3">
                                    <a href={ref.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline underline-offset-2">{ref.title}<ArrowUpRight aria-hidden className="size-3 shrink-0" /></a>
                                    <p className="mt-1 text-xs text-muted-foreground">Search: {ref.query}</p>
                                    <p className="mt-2 text-sm leading-6">{ref.pattern}</p>
                                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{ref.caveat}</p>
                                </article>
                            ))}
                        </div>}
                        <p className="mt-4 text-xs leading-5 text-muted-foreground"><a className="underline underline-offset-2" href={GOOGLE_HELPFUL_CONTENT}>Helpful content guidance</a> · <a className="underline underline-offset-2" href={GOOGLE_DOORWAY_GUIDANCE}>Doorway abuse policy</a></p>
                    </section>
                    <section aria-labelledby="check-title" className="rounded-2xl border border-border bg-card p-5">
                        <h2 id="check-title" className="text-lg font-semibold">Before publishing</h2>
                        <ul className="mt-3 space-y-3 text-sm leading-6 text-muted-foreground">
                            {template.checks.map(check => <li key={check} className="flex items-start gap-2"><Check aria-hidden className="mt-1 size-4 shrink-0 text-primary" />{check}</li>)}
                        </ul>
                        <p className="mt-4 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">Try the page playbook on two or three pages. Compare target queries, landing-page clicks, and qualified calls or forms over comparable periods before and after launch.</p>
                    </section>
                </aside>
            </div>
        </div>
    );
}
