import { DeliverablesScopeList } from './DeliverablesScopeList';
import type { ClientProject } from '@/lib/types';

/** Saved setup scope, shown on the existing overview. */
export function ClientSetupScopeCard({ client, showTrackingNote }: { client: ClientProject; showTrackingNote?: boolean }) {
    const scope = client.setupScope;
    if (!scope) return null;
    if (scope.mode === 'deliverables') {
        return (
            <section className="mb-6 rounded-xl border bg-card p-5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">Deliverables engagement</h2>
                    {client.status === 'Onboarding' && <span className="text-xs text-muted-foreground">Planned · starts at launch</span>}
                </div>
                {showTrackingNote && (
                    <p className="mb-3 text-sm text-muted-foreground">
                        The Deliverables plan tracks monthly, quarterly, and one-time work for this client.
                    </p>
                )}
                <DeliverablesScopeList lines={scope.deliverables ?? []} />
            </section>
        );
    }
    const services = [
        { label: scope.mode === 'monthly' ? scope.hoursMode === 'committed' ? 'SEO commitment' : 'SEO allowance' : 'SEO estimate', value: scope.mode === 'custom' ? 'Custom scope' : `${client.seoHours}h / month` },
        ...(scope.mode === 'monthly' && scope.contentPieces > 0 ? [{ label: 'Content', value: `${scope.contentPieces} pieces / month · Delivered` }] : []),
        ...(scope.gbp ? [{ label: 'Google Business Profile', value: 'Optimization + Management' }] : []),
        ...(scope.listings ? [{ label: 'Directory Listings', value: 'One-time activation + managed listings' }] : []),
    ];
    return <section className="mb-6 rounded-xl border bg-card p-5"><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">Service scope</h2><span className="text-xs text-muted-foreground">{client.status === 'Onboarding' ? 'Planned · recurring services start at launch' : scope.mode === 'monthly' ? 'Monthly engagement' : 'Custom engagement'}</span></div><dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{services.map(service => <div key={service.label}><dt className="text-xs text-muted-foreground">{service.label}</dt><dd className="mt-1 text-sm font-medium">{service.value}</dd></div>)}</dl><p className="mt-4 border-t pt-3 text-xs text-muted-foreground">Onboarding: {client.onboardingDate} · {scope.onboardingBudget === 'separate' ? 'Preparation tracked separately from monthly hours' : 'Budget-counting preparation allocated to first launched month'}</p></section>;
}
