import { cookies } from 'next/headers';
import { ownerDesign } from '@/lib/dashboard/owner-design';
import { Geist } from 'next/font/google';
import './experience.css';
import './client-experience.css';
import './work-experience.css';
import './approved.css';
import './internal.css';
import './intelligence.css';
import { ownerPilot } from '@/lib/dashboard/owner-pilot';
import { BrandThemeStyle } from '@/components/providers/brand-theme-style';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { OrganizationProvider } from '@/components/providers/organization-provider';
import { deliverablesTimelineEnabled } from '@/lib/deliverables-timeline/flags';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';

const geist = Geist({ subsets: ['latin'], variable: '--font-ops', preload: false });

/**
 * Server layout for the dashboard segment.
 *
 * Exists so the organization's brand colour can be resolved during SSR and
 * emitted with the first byte of HTML — the interactive shell below is a
 * client component and cannot do that itself.
 */
export default async function DashboardLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const boot = await loadDashboardBootstrap();
    const session = boot.status === 'unknown' ? null : boot.session;
    const design = ownerDesign(process.env, session);
    const enabled = design && (await cookies()).get('seo-owner-design')?.value === 'on';
    return (
        <>
            <BrandThemeStyle theme={session?.theme} />
            <OrganizationProvider initial={session ? { organization: session.organization, memberships: session.memberships } : null}>
                <DashboardShell
                    designAvailable={!!design}
                    experience={enabled ? { organizationId: design.organizationId, cobalt: true } : null}
                    fontClass={geist.variable}
                    deliverablesEnabled={deliverablesTimelineEnabled()}
                    ownerAccess={ownerPilot(process.env, session)}
                >
                    {children}
                </DashboardShell>
            </OrganizationProvider>
        </>
    );
}
