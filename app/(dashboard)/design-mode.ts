'use server';

import { cookies } from 'next/headers';
import { loadDashboardBootstrap } from '@/lib/organization/load-dashboard-session';
import { ownerDesign } from '@/lib/dashboard/owner-design';

export async function setDesignMode(form: FormData) {
    const boot = await loadDashboardBootstrap();
    if (boot.status !== 'ready' || !ownerDesign(process.env, boot.session)) return;
    const jar = await cookies();
    if (form.get('mode') === 'owner') {
        jar.set('seo-owner-design', 'on', { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.VERCEL_ENV === 'production' });
    } else {
        jar.delete('seo-owner-design');
    }
}
