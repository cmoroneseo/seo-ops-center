import { cookies } from 'next/headers';
import { OWNER_DESIGN_COOKIE, ownerDesignExperience } from '@/lib/dashboard/owner-design';
import { Geist } from 'next/font/google';
import './experience.css';
import './client-experience.css';
import './work-experience.css';
import '@/components/change-log/testing.css';
import './approved.css';
import './deliverables-plan.css';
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
    const design = ownerDesignExperience(process.env, session, (await cookies()).get(OWNER_DESIGN_COOKIE)?.value);
    return (
        <>
            <BrandThemeStyle theme={session?.theme} />
            <OrganizationProvider initial={session ? { organization: session.organization, memberships: session.memberships } : null}>
                <DashboardShell
                    designAvailable={design.available}
                    experience={design.experience}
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
