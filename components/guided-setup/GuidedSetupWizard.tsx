'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { GuidedSetupKeywords } from './GuidedSetupKeywords';
import { GoogleAccessStrip } from '@/components/onboarding/GoogleAccessStrip';
import { Button } from '@/components/ui/button';
import { sharedSeedKeywords, type ClientKeyword } from '@/lib/client-keywords/keywords';
import { saveGuidedSetupAction } from '@/lib/guided-setup/client';
import { guidedSetupProgress, type GuidedSetupStep, type GuidedSetupStepId } from '@/lib/guided-setup/steps';
import type { GoogleAccess } from '@/lib/onboarding/google-access';
import { cn } from '@/lib/utils';

const STATE_LABELS: Record<GuidedSetupStep['state'], string> = {
    coming_soon: 'Coming soon',
    skipped: 'Skipped',
    done: 'Done',
    todo: 'Not started',
};

export function GuidedSetupWizard({ clientId, googleAccess, skippedSteps, clientKeywords, rivals: initialRivals }: {
    clientId: string;
    googleAccess: GoogleAccess;
    skippedSteps: GuidedSetupStepId[];
    clientKeywords: ClientKeyword[];
    rivals: string[];
}) {
    const router = useRouter();
    const [keywords, setKeywords] = useState(clientKeywords);
    const [rivals, setRivals] = useState(initialRivals);
    const { steps } = guidedSetupProgress({ googleAccess, keywords: sharedSeedKeywords(keywords), rivals });
    const [selected, setSelected] = useState(() => (
        Math.max(0, steps.findIndex(step => step.state === 'todo' && !skippedSteps.includes(step.id)))
    ));
    const [skipped, setSkipped] = useState(skippedSteps);
    const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'error'>('idle');
    const [keywordSaving, setKeywordSaving] = useState(false);
    const step = steps[selected];
    const available = steps.filter(item => item.built);
    const complete = available.filter(item => item.done && !skipped.includes(item.id)).length;
    const overviewHref = `/workspace/${encodeURIComponent(clientId)}?tab=overview`;
    const nextStep = steps[selected + 1];
    const stepSkipped = skipped.includes(step.id);
    const saving = saveStatus === 'saving' || keywordSaving;

    function selectStep(index: number) {
        setSelected(index);
        setSaveStatus('idle');
    }

    async function toggleSkip() {
        setSaveStatus('saving');
        try {
            const saved = await saveGuidedSetupAction(clientId, { action: stepSkipped ? 'unskip' : 'skip', step: step.id });
            setSkipped(saved.skippedSteps);
            setSaveStatus('idle');
            if (!stepSkipped) {
                if (nextStep) selectStep(selected + 1);
                else router.push(overviewHref);
            }
        } catch {
            setSaveStatus('error');
        }
    }

    return (
        <div data-ops-page="setup" className="max-w-5xl space-y-5">
            <header className="space-y-2">
                <Link href={overviewHref} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
                    <ArrowLeft aria-hidden="true" className="size-4" />
                    Client overview
                </Link>
                <h1 className="text-2xl font-semibold tracking-tight">Guided setup</h1>
                <div className="ops-setup-progress hidden">
                    <progress aria-label="Completed setup steps" value={complete} max={available.length || 1} />
                    <span>{complete} of {available.length} available steps complete</span>
                </div>
            </header>
            <div className="grid items-start gap-4 md:grid-cols-[15rem_minmax(0,1fr)]">
                <nav aria-label="Setup steps" className="rounded-xl border border-border bg-card p-2">
                    <ol className="space-y-1">
                        {steps.map((item, index) => (
                            <li key={item.id} data-completed={item.done && !skipped.includes(item.id)}>
                                <button
                                    type="button"
                                    aria-current={index === selected ? 'step' : undefined}
                                    disabled={saving}
                                    onClick={() => selectStep(index)}
                                    className={cn(
                                        'w-full rounded-lg px-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring',
                                        index === selected && 'bg-accent text-accent-foreground',
                                    )}
                                >
                                    <span className="block text-sm font-medium">{item.label}</span>
                                    <span className="block text-xs text-muted-foreground">
                                        {STATE_LABELS[skipped.includes(item.id) ? 'skipped' : item.state]}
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
                        <GuidedSetupKeywords
                            clientId={clientId}
                            keywords={keywords}
                            rivals={rivals}
                            busy={saving}
                            onBusy={setKeywordSaving}
                            onKeywords={setKeywords}
                            onRivals={setRivals}
                        />
                    )}
                    {saveStatus === 'error' && <p role="alert" className="text-sm text-destructive">Unable to save this step. Try again.</p>}
                    <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                        <Button type="button" variant="ghost" disabled={saving} onClick={() => void toggleSkip()}>
                            {stepSkipped ? 'Unskip' : 'Skip'}
                        </Button>
                        <Button
                            type="button"
                            disabled={saving}
                            onClick={() => nextStep ? selectStep(selected + 1) : router.push(overviewHref)}
                        >
                            Continue
                        </Button>
                    </div>
                </section>
            </div>
        </div>
    );
}
