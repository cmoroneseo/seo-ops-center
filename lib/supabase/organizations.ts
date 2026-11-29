import { createClient } from './client';
import { OrganizationMember, User } from '../types';
import { OrganizationTheme, parseTheme } from '../theme/palette';

export async function getOrganizationMembers(organizationId: string): Promise<(OrganizationMember & { user: User })[]> {
    const supabase = createClient();
    if (!supabase) return [];

    try {
        const { data, error } = await supabase
            .from('organization_members')
            .select(`
                *,
                user:users(*)
            `)
            .eq('organization_id', organizationId);

        if (error) throw error;

        return (data || []).map((m: any) => ({
            id: m.id,
            organizationId: m.organization_id,
            userId: m.user_id,
            role: m.role,
            createdAt: m.created_at,
            basecampPersonId: m.basecamp_person_id ?? undefined,
            user: {
                id: m.user.id,
                email: m.user.email,
                fullName: m.user.full_name,
                avatarUrl: m.user.avatar_url,
                systemRole: m.user.system_role
            }
        }));
    } catch (err) {
        console.error('Error fetching members:', err);
        return [];
    }
}

export async function updateMemberBasecampPersonId(
    organizationId: string,
    userId: string,
    basecampPersonId: string | null,
): Promise<{ success: boolean; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };
    const { error } = await supabase
        .from('organization_members')
        .update({ basecamp_person_id: basecampPersonId || null })
        .eq('organization_id', organizationId)
        .eq('user_id', userId);
    if (error) return { success: false, error: error.message };
    return { success: true };
}

/**
 * Persist the organization's brand theme.
 *
 * Gated by the existing "Owners can update their own organizations" RLS
 * policy — a non-owner's write is rejected by Postgres, not merely hidden in
 * the UI. The value is normalised through parseTheme first so a malformed hex
 * can never reach the column.
 */
export async function updateOrganizationTheme(
    organizationId: string,
    theme: OrganizationTheme,
): Promise<{ success: boolean; error?: string }> {
    const supabase = createClient();
    if (!supabase) return { success: false, error: 'Supabase not initialized' };

    const { error } = await supabase
        .from('organizations')
        .update({ theme: parseTheme(theme) })
        .eq('id', organizationId);

    if (error) return { success: false, error: error.message };
    return { success: true };
}
