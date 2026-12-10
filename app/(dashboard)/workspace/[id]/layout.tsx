import { AiSearchProvider } from '@/components/workspace/ClientAiSearchCard';
import { gscAiSearchEnabled } from '@/lib/gsc/flags';
import { SeoPlanStageListProvider } from '@/components/seo-plan/use-seo-plan-stage-list';
import { SeoPlanV2Provider } from '@/components/seo-plan/use-seo-plan-v2';
import { resolveSessionOrganization } from '@/lib/reports/session-org';
import { seoPlanStageListEnabled, seoPlanV2Enabled } from '@/lib/seo-plan/flags';
import { ClientKeywordProvider } from '@/components/guided-setup/ClientKeywordProvider';
import { guidedSetupEnabledForClient } from '@/lib/guided-setup/flags';
import { requireClientOrgMember } from '@/lib/security/tenant-authz';

/**
 * The client workspace is a client page. Resolve the Plan v2 flag and the
 * stage-list flag here so the first paint already knows which plan to draw.
 */
export default async function WorkspaceClientLayout({
    children,
    params,
}: {
    children: React.ReactNode;
    params: Promise<{ id: string }>;
}) {
    const { id } = await params;
    const keywordAccess = guidedSetupEnabledForClient(id)
        ? await requireClientOrgMember(id)
        : null;
    let enabled: boolean | null = null;
    let stageList = false;
    try {
        const session = await resolveSessionOrganization();
        if (session.ok) {
            enabled = seoPlanV2Enabled(process.env, session.organizationId);
            stageList = seoPlanStageListEnabled(process.env, session.organizationId);
        }
    } catch {
        enabled = null;
        stageList = false;
    }
    return (
        <SeoPlanV2Provider enabled={enabled}>
            <SeoPlanStageListProvider enabled={stageList}>
                <AiSearchProvider value={gscAiSearchEnabled()}>
                    <ClientKeywordProvider value={keywordAccess?.ok ? keywordAccess.clientId : null}>
                        {children}
                    </ClientKeywordProvider>
                </AiSearchProvider>
            </SeoPlanStageListProvider>
        </SeoPlanV2Provider>
    );
}
