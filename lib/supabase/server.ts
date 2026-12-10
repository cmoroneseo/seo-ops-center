import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

export async function createUserSupabaseClient() {
    const cookieStore = await cookies();
    return createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll() { return cookieStore.getAll(); },
                setAll(values) {
                    for (const { name, value, options } of values) {
                        cookieStore.set(name, value, options);
                    }
                },
            },
        },
    );
}
