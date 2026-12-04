'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDownToLine, ArrowUpRight, BookOpen, Check, Clipboard, Columns2, LayoutTemplate, MapPin, Monitor, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { buildTemplateBrief, PAGE_TEMPLATES, type BriefInputs, type PageTemplate } from '@/lib/page-templates/templates';
import { TEMPLATE_EXAMPLES, type TemplateExampleView } from '@/lib/page-templates/examples';
import { GOOGLE_DOORWAY_GUIDANCE, GOOGLE_HELPFUL_CONTENT, RESEARCH_DATE, TEMPLATE_REFERENCES } from '@/lib/page-templates/evidence';

const fields = [
    { key: 'brand', label: 'Brand', placeholder: 'Your client’s brand' },
    { key: 'service', label: 'Service or trade', placeholder: 'e.g. Drain cleaning' },
    { key: 'city', label: 'City / market', placeholder: 'e.g. Riverside, CA' },
] as const;

export default function PageTemplateLibrary({ template }: { template: PageTemplate }) {
    const [view, setView] = useState<TemplateExampleView>('desktop');
    const [inputs, setInputs] = useState<BriefInputs>({});
    const [notice, setNotice] = useState<{ templateId: string; message: string } | null>(null);
    const references = TEMPLATE_REFERENCES[template.id];
    const example = TEMPLATE_EXAMPLES[template.id];
    const exampleImage = '/page-template-examples/' + template.id + '-' + view + '.webp';

    async function copyBrief() {
        try {
            await navigator.clipboard.writeText(buildTemplateBrief(template, inputs));
            setNotice({ templateId: template.id, message: 'Brief copied to clipboard.' });
        } catch {
            setNotice({ templateId: template.id, message: 'Clipboard unavailable. Download the brief instead.' });
        }
    }

    function downloadBrief() {
        const blob = new Blob([buildTemplateBrief(template, inputs)], { type: 'text/markdown;charset=utf-8' });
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
        <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
            <header className="rounded-2xl border border-border bg-card p-5 sm:p-7">
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
                    <LayoutTemplate aria-hidden className="size-4" /> Content operations
                </div>
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Page Template Library</h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                    Start with the page that matches the search. Compare the visual example with real pages, then hand your writer a reusable brief.
                </p>
            </header>

            <nav aria-label="Page templates" className="grid gap-3 sm:grid-cols-3">
                {PAGE_TEMPLATES.map(item => {
                    const active = item.id === template.id;
                    const Icon = item.id === 'service-page' ? LayoutTemplate : item.id === 'city-page' ? MapPin : Columns2;
                    return (
                        <Link key={item.id} href={'/page-templates?template=' + item.id} scroll={false}
                            aria-current={active ? 'page' : undefined}
                            className={cn('flex items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors', active ? 'border-primary/65 bg-primary/10' : 'border-border bg-card hover:bg-muted/50')}>
                            <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground')} />
                            <span><span className="block text-sm font-semibold">{item.name}</span><span className="mt-1 block text-xs text-muted-foreground">{item.intent}</span></span>
                        </Link>
                    );
                })}
            </nav>

            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.65fr)]">
                <section aria-labelledby="wireframe-title" className="min-w-0 rounded-2xl border border-border bg-card">
                    <header className="space-y-4 border-b border-border p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div><h2 id="wireframe-title" className="text-lg font-semibold">{template.name}</h2><code className="mt-1 block break-all text-xs text-muted-foreground">{template.path}</code></div>
                            <div role="group" aria-label="Example display size" className="flex rounded-lg border border-border bg-background p-0.5">
                                <Button size="sm" variant={view === 'desktop' ? 'secondary' : 'ghost'} aria-pressed={view === 'desktop'} onClick={() => setView('desktop')}><Monitor aria-hidden />Desktop</Button>
                                <Button size="sm" variant={view === 'mobile' ? 'secondary' : 'ghost'} aria-pressed={view === 'mobile'} onClick={() => setView('mobile')}><Smartphone aria-hidden />Mobile</Button>
                            </div>
                        </div>
                        <div className="grid gap-3 text-sm leading-6 sm:grid-cols-2">
                            <p><strong className="font-medium">Use when</strong><br /><span className="text-muted-foreground">{template.useWhen}</span></p>
                            <p><strong className="font-medium">Skip when</strong><br /><span className="text-muted-foreground">{template.avoidWhen}</span></p>
                        </div>
                    </header>
                    <figure className="space-y-3 bg-muted/25 p-4 sm:p-5">
                        <figcaption className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                                <p className="text-sm font-semibold">{example.title}</p>
                                <p className="mt-0.5 text-xs text-muted-foreground">Illustrative example for fictional Fieldwork Plumbing</p>
                            </div>
                            <a href={exampleImage} target="_blank" rel="noreferrer"
                                className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline underline-offset-2">
                                Open full-size preview<span className="sr-only"> (opens in a new tab)</span><ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
                            </a>
                        </figcaption>
                        <div key={exampleImage} role="region" aria-label={view === 'mobile' ? 'Scrollable mobile design' : 'Scrollable desktop design'} tabIndex={0}
                            className="max-h-[36rem] overflow-auto rounded-xl border border-border bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                            <Image src={exampleImage} alt={example.title + ', ' + view + ' page mockup for Fieldwork Plumbing.'}
                                {...example.sizes[view]} unoptimized
                                className={cn('mx-auto h-auto w-full', view === 'mobile' ? 'max-w-[430px]' : 'min-w-[540px]')} />
                        </div>
                        <p className="text-xs leading-5 text-muted-foreground">{example.takeaway} Scroll inside the preview to see the whole layout.</p>
                    </figure>
                    <details className="border-t border-border p-5">
                        <summary className="cursor-pointer text-sm font-semibold">Page structure and writing guidance</summary>
                        <ol className="mt-3 list-decimal space-y-3 pl-5 marker:text-muted-foreground">
                            {template.sections.map(section => (
                                <li key={section.title} className="pl-1 text-sm leading-6">
                                    <h3 className="font-semibold">{section.title}{section.optional ? ' (optional)' : ''}</h3>
                                    <p className="text-muted-foreground">{section.guidance}</p>
                                </li>
                            ))}
                        </ol>
                    </details>
                    <div className="border-t border-border p-5"><h3 className="mb-1 text-sm font-semibold">Internal links</h3><p className="text-sm leading-6 text-muted-foreground">{template.primaryLink}</p></div>
                </section>

                <aside className="space-y-5">
                    <section aria-labelledby="brief-title" className="rounded-2xl border border-border bg-card p-5">
                        <h2 id="brief-title" className="text-lg font-semibold">Make a writer brief</h2>
                        <p className="mt-1 text-sm text-muted-foreground">Fill these in or leave placeholders. Nothing is published or saved to a client.</p>
                        <div className="mt-4 grid gap-3">
                            {fields.filter(field => template.id !== 'service-page' || field.key !== 'city').map(({ key, label, placeholder }) => (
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
                        <h2 id="references-title" className="flex items-center gap-2 text-lg font-semibold"><BookOpen aria-hidden className="size-4" />SERP references</h2>
                        <p className="mt-2 text-sm leading-6 text-muted-foreground">Observed in public web search on {RESEARCH_DATE}. These are examples of layouts that surfaced for the listed queries. Exact Google positions, searcher location, and device were not verified. These observations cannot show what caused a result.</p>
                        <div className="mt-4 space-y-4">
                            {references.map(ref => (
                                <article key={ref.url} className="border-t border-border pt-3">
                                    <a href={ref.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline underline-offset-2">{ref.title}<ArrowUpRight aria-hidden className="size-3 shrink-0" /></a>
                                    <p className="mt-1 text-xs text-muted-foreground">Search: {ref.query}</p>
                                    <p className="mt-2 text-sm leading-6">{ref.pattern}</p>
                                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{ref.caveat}</p>
                                </article>
                            ))}
                        </div>
                        <p className="mt-4 text-xs leading-5 text-muted-foreground"><a className="underline underline-offset-2" href={GOOGLE_HELPFUL_CONTENT}>Helpful content guidance</a> · <a className="underline underline-offset-2" href={GOOGLE_DOORWAY_GUIDANCE}>Doorway abuse policy</a></p>
                    </section>
                    <section aria-labelledby="check-title" className="rounded-2xl border border-border bg-card p-5">
                        <h2 id="check-title" className="text-lg font-semibold">Before publishing</h2>
                        <ul className="mt-3 space-y-3 text-sm leading-6 text-muted-foreground">
                            {template.checks.map(check => <li key={check} className="flex items-start gap-2"><Check aria-hidden className="mt-1 size-4 shrink-0 text-primary" />{check}</li>)}
                        </ul>
                        <p className="mt-4 border-t border-border pt-3 text-xs leading-5 text-muted-foreground"><strong className="font-medium text-foreground">Pilot first:</strong> Try the template on two or three pages. Compare target queries, landing-page clicks, and qualified calls or forms over comparable periods before and after launch.</p>
                    </section>
                </aside>
            </div>
        </div>
    );
}
