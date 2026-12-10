import { notFound } from 'next/navigation';
import { GuidedSetupWizard } from '@/components/guided-setup/GuidedSetupWizard';
import { guidedSetupEnabledForClient } from '@/lib/guided-setup/flags';
import { loadGuidedSetup } from '@/lib/guided-setup/server';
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
    const { steps, googleAccess } = await loadGuidedSetup({ clientId, organizationId });
    return <GuidedSetupWizard clientId={clientId} steps={steps} googleAccess={googleAccess} />;
}
