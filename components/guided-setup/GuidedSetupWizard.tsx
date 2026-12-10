'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { GoogleAccessStrip } from '@/components/onboarding/GoogleAccessStrip';
import { Button, buttonVariants } from '@/components/ui/button';
import type { GuidedSetupStep, GuidedSetupStepId } from '@/lib/guided-setup/steps';
import type { GoogleAccess } from '@/lib/onboarding/google-access';
import { setupStepHref } from '@/lib/onboarding/setup-checklist';
import { cn } from '@/lib/utils';

const STATE_LABELS: Record<GuidedSetupStep['state'], string> = {
    coming_soon: 'Coming soon',
    skipped: 'Skipped',
    done: 'Done',
    todo: 'Not started',
};

export function GuidedSetupWizard({ clientId, steps, googleAccess }: {
    clientId: string;
    steps: GuidedSetupStep[];
    googleAccess: GoogleAccess;
}) {
    const [selected, setSelected] = useState(() => Math.max(0, steps.findIndex(step => step.state === 'todo')));
    const [skipped, setSkipped] = useState<Partial<Record<GuidedSetupStepId, boolean>>>({});
    const step = steps[selected];
    const overviewHref = `/workspace/${encodeURIComponent(clientId)}?tab=overview`;
    const nextStep = steps[selected + 1];

    function advance(skip: boolean) {
        if (step.built) setSkipped(previous => ({ ...previous, [step.id]: skip }));
        setSelected(selected + 1);
    }

    return (
        <div className="max-w-5xl space-y-5">
            <header className="space-y-2">
                <Link href={overviewHref} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
                    <ArrowLeft aria-hidden="true" className="size-4" />
                    Client overview
                </Link>
                <h1 className="text-2xl font-semibold tracking-tight">Guided setup</h1>
            </header>
            <div className="grid items-start gap-4 md:grid-cols-[15rem_minmax(0,1fr)]">
                <nav aria-label="Setup steps" className="rounded-xl border border-border bg-card p-2">
                    <ol className="space-y-1">
                        {steps.map((item, index) => (
                            <li key={item.id}>
                                <button
                                    type="button"
                                    aria-current={index === selected ? 'step' : undefined}
                                    onClick={() => setSelected(index)}
                                    className={cn(
                                        'w-full rounded-lg px-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring',
                                        index === selected && 'bg-accent text-accent-foreground',
                                    )}
                                >
                                    <span className="block text-sm font-medium">{item.label}</span>
                                    <span className="block text-xs text-muted-foreground">
                                        {STATE_LABELS[skipped[item.id] ? 'skipped' : item.state]}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ol>
                </nav>
                <section aria-labelledby="guided-setup-step" className="space-y-4 rounded-xl border border-border bg-card p-5 text-card-foreground">
                    <h2 id="guided-setup-step" className="text-lg font-semibold">{step.label}</h2>
                    {!step.built && <p className="text-sm text-muted-foreground">Coming soon</p>}
                    {step.id === 'connect-tracking' && (
                        <div>
                            <GoogleAccessStrip clientId={clientId} access={googleAccess} />
                            {googleAccess.gtm !== 'connected' && (
                                <p className="text-sm text-muted-foreground">Google Tag Manager is optional for this step.</p>
                            )}
                        </div>
                    )}
                    {step.id === 'keywords-competitors' && (
                        <Link href={setupStepHref(clientId, 'keywords', false)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                            Open topical map keyword setup
                        </Link>
                    )}
                    <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                        {nextStep ? (
                            <>
                                <Button type="button" variant="ghost" onClick={() => advance(true)}>Skip</Button>
                                <Button type="button" onClick={() => advance(false)}>Continue</Button>
                            </>
                        ) : (
                            <>
                                <Button asChild variant="ghost"><Link href={overviewHref}>Skip</Link></Button>
                                <Button asChild><Link href={overviewHref}>Continue</Link></Button>
                            </>
                        )}
                    </div>
                </section>
            </div>
        </div>
    );
}
