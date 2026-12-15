'use server';

import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { OWNER_DESIGN_COOKIE, ownerDesign } from '@/lib/dashboard/owner-design';

export async function setDesignMode(form: FormData) {
    const jar = await cookies();
    // Leaving the redesign never needs eligibility, so Back to Classic always clears it.
    if (form.get('mode') !== 'owner') {
        jar.delete(OWNER_DESIGN_COOKIE);
        redirect('/dashboard');
    }
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready' || !ownerDesign(process.env, boot.session)) return;
    jar.set(OWNER_DESIGN_COOKIE, 'on', { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.VERCEL_ENV === 'production' });
    redirect('/operations');
}
