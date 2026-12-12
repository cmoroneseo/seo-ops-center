'use client';
import { useTheme } from 'next-themes';
import NextLink from 'next/link';
import {
    ArrowLeft,
    House,
    ChartNoAxesColumnIncreasing,
    Layers,
    CheckCircle2,
    MessageSquare,
    Sun,
    Moon,
} from 'lucide-react';
import type { PortalClientScope } from '@/lib/portal/session';
import { PortalLink, usePortalView } from './PortalViewContext';

const pages = [
    ['', 'Overview', House],
    ['/reports', 'Reports', ChartNoAxesColumnIncreasing],
    ['/plan', 'Campaign', Layers],
    ['/pending', 'Approvals', CheckCircle2],
    ['/messages', 'Messages', MessageSquare],
] as const;
export function PortalHeader({
    contact,
    pendingCount,
    account,
    pathname,
}: {
    contact: PortalClientScope;
    pendingCount: number | null;
    account: React.ReactNode;
    pathname: string;
}) {
    const { readOnly, basePath } = usePortalView();
    const { resolvedTheme, setTheme } = useTheme();
    return (
        <header className="clientDesign print:hidden">
            <div className="portal">
                {readOnly && (
                    <aside className="pPreview" aria-label="Client preview">
                        <div>
                            <NextLink href={'/workspace/' + contact.clientId + '?tab=portal'}>
                                <ArrowLeft />
                                Back to workspace
                            </NextLink>
                            <span>Staff preview · Read-only</span>
                        </div>
                    </aside>
                )}
                <div className="pMast">
                    <div>
                        <PortalLink className="pIdentity" href="/portal">
                            {contact.logoUrl ? (
                                <img className="logo" alt="" src={contact.logoUrl} />
                            ) : (
                                <i className="logo">{contact.clientName.slice(0, 1)}</i>
                            )}
                            {contact.clientName}
                            <span>Client portal</span>
                        </PortalLink>
                        <b className="push">
                            <Layers />
                            {contact.organizationName}
                        </b>
                        <button
                            aria-label="Switch theme"
                            className="themeAction"
                            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                        >
                            <Sun className="hidden dark:block" />
                            <Moon className="dark:hidden" />
                        </button>
                        {account}
                    </div>
                    <div className="pNav" role="navigation" aria-label="Client portal">
                        {pages.map(([path, label, Icon]) => (
                            <PortalLink
                                key={label}
                                href={'/portal' + path}
                                aria-current={
                                    (path ? pathname.startsWith(basePath + path) : pathname === basePath)
                                        ? 'page'
                                        : undefined
                                }
                            >
                                <Icon />
                                {label}
                                {path === '/pending' && pendingCount !== null && (
                                    <span className="counter">{pendingCount}</span>
                                )}
                            </PortalLink>
                        ))}
                    </div>
                </div>
            </div>
        </header>
    );
}
