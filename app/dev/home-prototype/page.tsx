import { notFound } from 'next/navigation';
import { Geist } from 'next/font/google';
import HomePrototype from '@/components/home-prototype/HomePrototype';

/**
 * Home redesign prototype. Sample data only: no Supabase, no API calls.
 * Gated on VERCEL_ENV (not NODE_ENV) so Vercel preview deployments still render it.
 */

const geist = Geist({ subsets: ['latin'], variable: '--font-ops', preload: false });

export const metadata = { title: 'Home prototype — sample data' };

export default function HomePrototypePage() {
    if (process.env.VERCEL_ENV === 'production') notFound();
    return (
        <div className={geist.variable} style={{ background: '#F6F8FC', colorScheme: 'light' }}>
            <HomePrototype />
        </div>
    );
}
