import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OwnerAccess } from '@/components/approved/OwnerAccess';
import { campaignPilotEnabled } from '@/lib/dashboard/campaign-pilot';
import { currentStrategy } from '@/lib/dashboard/campaign-strategy';
import { ownerPilot } from '@/lib/dashboard/owner-pilot';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { createUserSupabaseClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Campaign strategy | SEO Ops', robots: { index: false, follow: false } };

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export default async function Strategy({ params }: { params: Promise<{ id: string; planId: string }> }) {
    if (!campaignPilotEnabled(process.env)) notFound();
    const { id, planId } = await params;
    if (!uuid.test(id) || !uuid.test(planId)) notFound();
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready') notFound();
    const access = ownerPilot(process.env, boot.session);
    if (!access) notFound();

    const db = await createUserSupabaseClient();
    const { data: client } = await db.from('clients').select('id,name')
        .eq('organization_id', access.organizationId).eq('id', id).maybeSingle().throwOnError();
    if (!client) notFound();
    // Never silently substitute another plan for a stale or cross-client link.
    const plan = await currentStrategy(access.organizationId, client.id);
    if (!plan || plan.id !== planId) notFound();

    return (
        <OwnerAccess {...access}>
            <article aria-label="Campaign strategy" className="mx-auto max-w-3xl space-y-6 break-words p-5 md:p-10">
                <Link className="text-primary underline" prefetch={false} href={'/experience/campaigns?client=' + client.id}>
                    Back to campaigns
                </Link>
                <header>
                    <p className="text-sm text-muted-foreground">{client.name} · Read-only strategy</p>
                    <h1 className="mt-2 text-3xl font-semibold">{plan.title}</h1>
                </header>
                <dl className="grid gap-4 rounded-xl border border-border bg-card p-5 sm:grid-cols-3">
                    <div><dt className="text-muted-foreground">Status</dt><dd>{plan.status.replaceAll('_', ' ')}</dd></div>
                    <div><dt className="text-muted-foreground">Start</dt><dd>{plan.start_date || 'Not set'}</dd></div>
                    <div><dt className="text-muted-foreground">Review</dt><dd>{plan.target_review_date || 'Not set'}</dd></div>
                </dl>
                <p className="whitespace-pre-wrap">{plan.summary || 'No summary recorded.'}</p>
                <Link className="inline-block text-primary underline" prefetch={false} href={'/workspace/' + client.id + '?tab=campaign'}>
                    Open separate SEO checklist
                </Link>
            </article>
        </OwnerAccess>
    );
}
