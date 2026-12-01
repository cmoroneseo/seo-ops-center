import Link from 'next/link';
import { cn } from '@/lib/utils';
import { isClientLinkActive, type StaffSection } from '@/lib/nav/staff-shell';

export function ClientMobileTabStrip({
    sections,
    pathname,
    search,
    flags,
}: {
    sections: StaffSection[];
    pathname: string;
    search: string;
    flags: Parameters<typeof isClientLinkActive>[3];
}) {
    const links = sections.flatMap(section => [
        ...section.links.flatMap(link => [link, ...(link.children ?? [])]),
        ...(section.overflow ?? []),
    ]);

    return (
        <nav
            aria-label="Client sections"
            className="fixed inset-x-0 top-[calc(3.5rem+env(safe-area-inset-top))] z-40 flex h-11 overflow-x-auto border-b border-border bg-card px-3 lg:hidden"
        >
            {links.map(link => {
                const active = isClientLinkActive(pathname, search, link, flags);
                return (
                    <Link
                        key={link.id}
                        href={link.href}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                            'flex shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium focus-visible:outline-offset-[-2px]',
                            active ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
                        )}
                    >
                        {link.label}
                    </Link>
                );
            })}
        </nav>
    );
}
