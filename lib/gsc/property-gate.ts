export const GSC_PROPERTY_REQUIRED = 'Select a GSC property first';

/** Same rule the Search dashboard uses: a live GSC row with a selected property. */
export function gscPropertyIsSelected(rows: readonly {
    service: string;
    syncStatus: string;
    selectedProperty?: string;
}[]): boolean {
    return rows.some(row => row.service === 'gsc'
        && row.syncStatus !== 'disconnected'
        && row.syncStatus !== 'pending_setup'
        && Boolean(row.selectedProperty));
}

export function missingGscPropertyBody(range: { start?: string | null; end?: string | null } = {}) {
    return {
        connected: false as const,
        error: GSC_PROPERTY_REQUIRED,
        property: null,
        start: range.start ?? null,
        end: range.end ?? null,
        grain: 'property',
        days: [] as [],
        rows: [] as [],
        missingDates: [] as string[],
        nextOffset: null,
        coverageNote: '',
    };
}

export function missingGscPropertyResponse(range: { start?: string | null; end?: string | null } = {}) {
    return Response.json(missingGscPropertyBody(range));
}

function integrationRows(value: unknown) {
    if (!Array.isArray(value)) return [];
    return value.flatMap(row => {
        if (!row || typeof row !== 'object') return [];
        const record = row as { service?: unknown; syncStatus?: unknown; selectedProperty?: unknown; needsPropertySetup?: unknown };
        if (typeof record.service !== 'string' || typeof record.syncStatus !== 'string') return [];
        return [{
            service: record.service,
            syncStatus: record.syncStatus,
            selectedProperty: typeof record.selectedProperty === 'string' ? record.selectedProperty : undefined,
            needsPropertySetup: record.needsPropertySetup === true,
        }];
    });
}

export function isMissingGscProperty(payload: unknown): boolean {
    return Boolean(payload) && typeof payload === 'object' && (payload as { connected?: unknown }).connected === false;
}

/** True when a property is selected, false when it is not, null when status could not be read. */
export async function gscPropertySelected(
    organizationId: string,
    clientId: string,
    signal: AbortSignal,
    request: typeof fetch = fetch,
): Promise<boolean | null> {
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    try {
        const params = new URLSearchParams({ clientId, orgId: organizationId });
        const response = await request(`/api/integrations/status?${params}`, {
            signal,
            credentials: 'same-origin',
            cache: 'no-store',
        });
        if (!response.ok) return null;
        const body = await response.json().catch(() => ({})) as { integrations?: unknown };
        return gscPropertyIsSelected(integrationRows(body.integrations));
    } catch (error) {
        if (signal.aborted) throw error;
        return null;
    }
}
