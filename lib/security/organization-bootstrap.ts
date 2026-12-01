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
    seedOrganization(organizationId: string): Promise<{ success: boolean; error?: string }>;
}

const DEMO_SEED_FAILURE = 'Your agency was created, but we couldn’t finish adding demo data. You can retry or continue without adding more demo data.';

function demoSeedFailure(detail: unknown) {
    const message = detail instanceof Error ? detail.message : typeof detail === 'string' ? detail : '';
    const trimmed = message.trim();
    return trimmed ? `${DEMO_SEED_FAILURE} ${trimmed}` : DEMO_SEED_FAILURE;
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
            // The organization already exists, so the page can retry the seed.
            // The write's own message stays visible instead of being replaced.
            return { organization, seedError: demoSeedFailure(result.error) };
        } catch (error) {
            return { organization, seedError: demoSeedFailure(error) };
        }
    }

    return { organization, seedError: null };
}
