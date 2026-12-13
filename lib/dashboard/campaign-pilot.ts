import { nextMilestone, timelineModel } from '../campaign-workspace/initiatives';
import { mapInitiative } from '../supabase/campaign-initiatives';

export function campaignRoadmap(rows: Record<string, unknown>[], org: string, client: string, today: string) {
    const initiatives = rows.map(row => {
        if (row.organization_id !== org || row.client_id !== client) throw new Error('Campaign scope mismatch');
        return mapInitiative(row, []);
    });
    const owners = new Map(initiatives.map(i => [i.id, i.ownerName]));
    const timeline = timelineModel(initiatives, today);
    return {
        next: nextMilestone(initiatives, today),
        blocked: initiatives.filter(i => i.state === 'blocked').length,
        rows: timeline.rows.map(row => ({ ...row, owner: owners.get(row.id) || 'Unassigned' })),
    };
}

export function strategyPath(clientId: string, planId: string) {
    return '/workspace/' + encodeURIComponent(clientId) + '/strategy/' + encodeURIComponent(planId);
}

export function campaignPilotEnabled(env: Record<string, string | undefined>) {
    return env.SEO_OPS_CLIENT_DIRECTORY === 'true' && env.SEO_OPS_CAMPAIGN_PILOT === 'true';
}
