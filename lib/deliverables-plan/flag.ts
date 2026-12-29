/** Opt in to Deliverables plan setup. Existing plans remain readable when off. */
export function deliverablesPlanEnabled(env?: { NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED?: string }): boolean {
    // Keep the static reference so Next can inline it in client bundles.
    return (env ? env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED : process.env.NEXT_PUBLIC_DELIVERABLES_PLAN_ENABLED) === 'true';
}
