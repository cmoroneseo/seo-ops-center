import { notFound } from 'next/navigation';
import { GuidedSetupWizard } from '@/components/guided-setup/GuidedSetupWizard';
import { guidedSetupEnabledForClient } from '@/lib/guided-setup/flags';
import { loadGuidedSetupFacts } from '@/lib/guided-setup/server';
import { guidedSetupProgress } from '@/lib/guided-setup/steps';
import { requireClientOrgMember } from '@/lib/security/tenant-authz';

export default async function GuidedSetupPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!guidedSetupEnabledForClient(id)) notFound();

    const access = await requireClientOrgMember(id);
    if (!access.ok) {
        if (access.status === 500) throw new Error(access.error);
        notFound();
    }

    const { clientId, organizationId } = access;
    const { preferences, ...facts } = await loadGuidedSetupFacts({ clientId, organizationId });
    const { steps } = guidedSetupProgress(facts);
    return (
        <GuidedSetupWizard
            key={clientId}
            clientId={clientId}
            steps={steps}
            googleAccess={facts.googleAccess}
            skippedSteps={preferences.skippedSteps}
        />
    );
}
