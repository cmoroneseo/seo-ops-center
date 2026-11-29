import type { Metadata } from 'next';

export const metadata: Metadata = {
    title: 'Terms of Service | SEO Ops Center',
    robots: { index: false },
};

export default function TermsPage() {
    return (
        <article className="mx-auto min-h-screen max-w-3xl space-y-8 px-4 pt-24 pb-16 text-white sm:px-6 sm:pt-28">
            <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 font-semibold text-amber-100">
                DRAFT — pending legal review. This text is not yet in effect.
            </p>

            <header className="space-y-2">
                <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Terms of Service</h1>
                <p className="text-white/70">Effective date [Effective date]</p>
            </header>

            <div className="space-y-8 leading-relaxed text-white/80 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-white">
                <p>These terms govern use of SEO Ops Center, a service provided by [Company legal name] for managing SEO workspaces, campaigns, and reporting.</p>

                <section>
                    <h2>Accounts and acceptable use</h2>
                    <p>Keep your account information accurate and your credentials secure. Use SEO Ops Center lawfully and respect others’ rights. Do not access workspaces without permission or interfere with the service.</p>
                </section>

                <section>
                    <h2>Workspace content and integrations</h2>
                    <p>You retain your rights in the content you provide. You give us permission to process your workspace data and files as needed to provide the service. Only upload or share content and connect third-party accounts when you have permission to do so. Connected services may have their own terms.</p>
                </section>

                <section>
                    <h2>Subscriptions and ending access</h2>
                    <p>If you choose a paid plan, the applicable fees, billing period, and cancellation terms will be provided when you select the plan. You may stop using the service at any time. We may suspend access for material violations of these terms or to protect the service or its users.</p>
                </section>

                <section>
                    <h2>Availability and results</h2>
                    <p>Service features and connected data sources may change or become unavailable. SEO Ops Center provides tools for managing and measuring SEO work. It does not guarantee rankings, traffic, or business outcomes.</p>
                </section>

                <section>
                    <h2>Governing law and contact</h2>
                    <p>These terms are governed by the laws of [Governing law jurisdiction]. For questions about these terms, contact [Contact email].</p>
                </section>
            </div>
        </article>
    );
}
