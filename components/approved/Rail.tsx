'use client';
import { useEffect, useState } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import {
    ChartNoAxesColumnIncreasing,
    Users,
    SquareCheckBig,
    Layers,
    BriefcaseBusiness,
    Building2,
    Star,
    ListChecks,
    Undo2,
} from 'lucide-react';
import { useCurrentMember } from '@/lib/hooks/useCurrentMember';
import { useOrganization } from '@/components/providers/organization-provider';
import { useAgencyDashboardEnabled } from '@/components/agency-dashboard/use-enabled';
import { agencyLinks, FOOTER_LINKS } from '@/lib/nav/staff-shell';
import { UserMenu } from '@/components/dashboard/UserMenu';
import { OrganizationSwitcher } from '@/components/organization-switcher';
import type { ClientProject } from '@/lib/types';
import { setDesignMode } from '@/app/(dashboard)/design-mode';
import { Mark } from './Mark';
import { useMyOverdueCount } from '@/lib/hooks/use-my-overdue-count';
import { MyTasksBadge } from '@/components/dashboard/MyTasksBadge';
import { ApprovalBadge } from '@/components/approvals-v2/Badge';

export function Rail({
    clients,
    close,
    classic,
}: {
    clients: ClientProject[];
    close: () => void;
    classic: () => void;
}) {
    const router = useRouter(),
        path = usePathname();
    const query = useSearchParams();
    const active =
        path === '/dashboard' && query.get('view') === 'priorities' ? '/dashboard?view=priorities' : path;
    const enabled = useAgencyDashboardEnabled();
    const { organization } = useOrganization();
    const { userId } = useCurrentMember();
    const overdue = useMyOverdueCount(organization?.id, userId);
    const [more, setMore] = useState(false);
    const [stars, setStars] = useState<string[]>([]);
    const [error, setError] = useState(false);
    const key = 'seo:stars:' + organization?.id + ':' + userId;
    const current = clients.find((c) => path === '/workspace/' + c.id || path === '/workspace/' + c.id + '/setup');
    useEffect(() => {
        try {
            const ids = JSON.parse(localStorage.getItem(key) ?? '[]');
            setStars(Array.isArray(ids) ? ids : []);
        } catch {
            setStars([]);
        }
    }, [key]);
    function toggle(id: string) {
        const next = stars.includes(id) ? stars.filter((i) => i !== id) : [...stars, id];
        try {
            localStorage.setItem(key, JSON.stringify(next));
            setError(false);
            setStars(next);
        } catch {
            setError(true);
        }
    }
    function go(url: string) {
        close();
        setMore(false);
        router.push(url);
    }
    const links = [
        ['Overview', '/dashboard', ChartNoAxesColumnIncreasing],
        ['Priorities', '/dashboard?view=priorities', ListChecks],
        ['Clients', '/workspace', Users],
        ['Tasks', '/tasks', SquareCheckBig],
        ['Portfolio', '/agency', Building2],
        ['Deliverables', '/deliverables', Layers],
        [
            'Reports',
            agencyLinks({ agencyDashboard: enabled }).find((l) => l.id === 'reports')!.href,
            ChartNoAxesColumnIncreasing,
        ],
    ] as const;
    function selected(url: string) {
        if (url.startsWith('/reports')) return path === '/reports' || path.startsWith('/reports/');
        if (url === '/workspace') return path === url || path.startsWith('/workspace/');
        return active === url;
    }
    return (
        <aside aria-label="Primary">
            <button className="brand" aria-label="SEO Ops home" onClick={() => go('/dashboard')}>
                {/* Static SVG wordmarks; CSS shows one per theme, so next/image adds nothing. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="wordmark" alt="SEO Ops" src="/seo-ops/logo.svg" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="wordmark" alt="SEO Ops" src="/seo-ops/reverse.svg" />
            </button>
            <nav>
                {links.map(([title, url, Icon]) =>
                    (url === '/agency' || title === 'Priorities') && !enabled ? null : (
                        <button
                            key={url}
                            className={selected(url) ? 'selected' : ''}
                            aria-current={selected(url) ? 'page' : undefined}
                            aria-label={url === '/tasks' && userId && overdue ? `Tasks (${overdue} of your tasks overdue)` : undefined}
                            onClick={() => go(url)}
                        >
                            <Icon />
                            {title}
                            {url === '/tasks' && <MyTasksBadge count={userId ? overdue : 0} />}
                        </button>
                    ),
                )}
                <button aria-expanded={more} onClick={() => setMore(!more)}>
                    <BriefcaseBusiness />
                    Operations
                </button>
                {more && (
                    <div className="moreOps">
                        {[
                            { href: '/operations', label: 'Operations overview' },
                            { href: '/operations?view=measurement', label: 'Measurement' },
                            ...agencyLinks({ agencyDashboard: false }).filter((l) =>
                                ['time', 'planner'].includes(l.id),
                            ),
                            { href: '/approvals', label: 'Approvals' },
                            ...FOOTER_LINKS,
                        ].map((l) => (
                            <button key={l.href} onClick={() => go(l.href)}>
                                {l.label}
                                {l.href === '/approvals' && <ApprovalBadge />}
                            </button>
                        ))}
                        <button onClick={classic}>All navigation</button>
                    </div>
                )}
                <form action={setDesignMode}>
                    <button name="mode" value="classic">
                        <Undo2 />
                        Back to Classic
                    </button>
                </form>
                <h3>
                    <Star fill="currentColor" />
                    Starred clients
                </h3>
                {clients
                    .filter((c) => stars.includes(c.id))
                    .map((c) => (
                        <button
                            key={c.id}
                            className={current?.id === c.id ? 'selected' : ''}
                            onClick={() => go('/workspace/' + c.id)}
                        >
                            <Mark client={c} name={c.clientName} />
                            {c.clientName}
                        </button>
                    ))}
                {current && (
                    <button onClick={() => toggle(current.id)}>
                        <Star />
                        {stars.includes(current.id) ? 'Unstar client' : 'Star client'}
                    </button>
                )}
                {!current && !stars.length && <small>Open a client to star it.</small>}
                {error && <small role="alert">Could not save stars on this device.</small>}
            </nav>
            <div className="native account">
                <OrganizationSwitcher />
                <UserMenu rail />
            </div>
        </aside>
    );
}
