interface OrganizationRecord {
    id: string;
    name: string;
    slug: string;
    subscription_status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';
    plan_type: 'starter' | 'pro' | 'agency' | 'enterprise' | null;
    created_at: string;
}

interface SetupDependencies {
    rpc(name: 'create_organization_with_owner', args: { p_name: string }): {
        single(): PromiseLike<{ data: OrganizationRecord | null; error: { message: string } | null }>;
    };
    seedOrganization(organizationId: string): Promise<{ success: boolean }>;
}

export async function setupOrganization(
    input: { name: string; seedDemo: boolean; organization?: OrganizationRecord },
    dependencies: SetupDependencies,
) {
    let organization = input.organization;
    if (!organization) {
        const { data, error } = await dependencies.rpc('create_organization_with_owner', { p_name: input.name }).single();
        if (!data || error) throw new Error(error?.message ?? 'Organization creation failed');
        organization = data;
    }

    if (input.seedDemo) {
        try {
            const result = await dependencies.seedOrganization(organization.id);
            if (result.success) return { organization, seedError: null };
        } catch {
            // Both failure modes leave the organization ready for a seed retry.
        }
        return { organization, seedError: 'Your agency was created, but we couldn’t finish adding demo data. You can retry or continue without adding more demo data.' };
    }

    return { organization, seedError: null };
}
