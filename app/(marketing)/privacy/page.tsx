import type { Metadata } from 'next';

export const metadata: Metadata = {
    title: 'Privacy Policy | SEO Ops Center',
    robots: { index: false },
};

export default function PrivacyPage() {
    return (
        <article className="mx-auto min-h-screen max-w-3xl space-y-8 px-4 pt-24 pb-16 text-white sm:px-6 sm:pt-28">
            <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 font-semibold text-amber-100">
                DRAFT — pending legal review. This text is not yet in effect.
            </p>

            <header className="space-y-2">
                <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Privacy Policy</h1>
                <p className="text-white/70">Effective date [Effective date]</p>
            </header>

            <div className="space-y-8 leading-relaxed text-white/80 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-white">
                <p>This policy describes how [Company legal name] handles information when you use SEO Ops Center.</p>

                <section>
                    <h2>Information we handle</h2>
                    <ul className="list-disc space-y-1 pl-5">
                        <li>Account information such as your name and email address.</li>
                        <li>Client and workspace data such as campaign plans, tasks, and reports.</li>
                        <li>Data from connected Google Search Console and Google Analytics properties, such as search and site performance metrics.</li>
                        <li>Files you upload, such as screenshots and documents.</li>
                    </ul>
                </section>

                <section>
                    <h2>How we use information</h2>
                    <p>We use information to operate accounts and workspaces, support collaboration, display connected analytics, generate reports, provide support, and protect the service.</p>
                </section>

                <section>
                    <h2>Who can access information</h2>
                    <p>Workspace members and invited recipients may see information you share with them. Service providers may process information to help operate SEO Ops Center. We may disclose information when required by law.</p>
                </section>

                <section>
                    <h2>Retention and your choices</h2>
                    <p>How long we keep information depends on why we collected it and any legal obligations that apply. You can manage your connected services and their permissions. Contact [Contact email] for privacy questions or to request access to, correction of, or deletion of personal information.</p>
                </section>
            </div>
        </article>
    );
}
