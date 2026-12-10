import type { GuidedSetupAction, GuidedSetupPreferences } from './handlers';

export async function saveGuidedSetupAction(clientId: string, action: GuidedSetupAction): Promise<GuidedSetupPreferences> {
    const response = await fetch(`/api/clients/${encodeURIComponent(clientId)}/guided-setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action),
    });
    if (!response.ok) throw new Error('Unable to save guided setup progress');
    return response.json();
}
