import type { KeywordAddResult } from '../keyword-tracking/store';
import type { ClientKeyword, ClientKeywordFields } from './keywords';

export function clientKeywordsPath(clientId: string): string {
    return `/api/clients/${encodeURIComponent(clientId)}/keywords`;
}

async function keywordRequest<T>(clientId: string, method: string, body?: unknown, suffix = ''): Promise<T> {
    const response = await fetch(clientKeywordsPath(clientId) + suffix, {
        method,
        ...(body === undefined ? {} : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) {
        throw new Error(payload?.error ?? 'Unable to complete the keyword request.');
    }
    return payload;
}

export async function listClientKeywords(clientId: string): Promise<ClientKeyword[]> {
    return (await keywordRequest<{ keywords: ClientKeyword[] }>(clientId, 'GET')).keywords;
}

export async function addClientKeyword(clientId: string, fields: ClientKeywordFields): Promise<ClientKeyword> {
    return (await keywordRequest<{ keyword: ClientKeyword }>(clientId, 'POST', fields)).keyword;
}

export async function deactivateClientKeyword(clientId: string, id: string): Promise<void> {
    await keywordRequest(clientId, 'PATCH', { id, active: false });
}

export async function saveClientKeywordSeeds(clientId: string, previous: string[], selected: string[]): Promise<ClientKeyword[]> {
    const result = await keywordRequest<{ keywords: ClientKeyword[] }>(clientId, 'PATCH', { action: 'save-seeds', previous, selected });
    return result.keywords;
}

export function promoteClientKeywords(clientId: string, ids: string[]): Promise<KeywordAddResult> {
    return keywordRequest(clientId, 'POST', { ids }, '/promote');
}
