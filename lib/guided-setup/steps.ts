import type { GoogleAccess } from '../onboarding/google-access';
import { competitorsAdded, keywordsChosen } from '../onboarding/setup-checklist';

export const GUIDED_SETUP_STEPS = [
    { id: 'business-profile', label: 'Business profile', built: false },
    { id: 'connect-tracking', label: 'Connect tracking', built: true },
    { id: 'keywords-competitors', label: 'Keywords & competitors', built: true },
    { id: 'team-workspace', label: 'Team workspace', built: false },
    { id: 'turn-on-tools', label: 'Turn on tools', built: false },
] as const;

type StepDefinition = (typeof GUIDED_SETUP_STEPS)[number];
export type GuidedSetupStepId = StepDefinition['id'];
export type GuidedSetupStep = StepDefinition & {
    state: 'coming_soon' | 'skipped' | 'done' | 'todo';
    done: boolean;
};

export function guidedSetupProgress({
    googleAccess,
    keywords,
    rivals,
    skippedSteps = [],
}: {
    googleAccess: GoogleAccess;
    keywords: readonly string[];
    rivals: readonly string[];
    skippedSteps?: readonly GuidedSetupStepId[];
}) {
    const completed = {
        'connect-tracking': googleAccess.gsc === 'connected' && googleAccess.ga4 === 'connected',
        'keywords-competitors': keywordsChosen(keywords) && competitorsAdded(rivals),
    };
    const steps = GUIDED_SETUP_STEPS.map((step): GuidedSetupStep => {
        if (!step.built) return { ...step, state: 'coming_soon', done: false };
        if (skippedSteps.includes(step.id)) return { ...step, state: 'skipped', done: false };
        const done = completed[step.id];
        return { ...step, state: done ? 'done' : 'todo', done };
    });
    return { done: steps.filter(step => step.done).length, total: GUIDED_SETUP_STEPS.length, steps };
}
