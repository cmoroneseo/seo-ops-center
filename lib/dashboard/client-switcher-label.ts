export interface ClientSwitcherChoice {
    id: string;
    name: string;
    chip: string;
}

export interface ClientSwitcherIdentity {
    name: string;
    detail: string;
    /** This organization has no clients. A stored id from another org is not a missing client. */
    empty: boolean;
}

/**
 * Chip copy for the sidebar and the mobile header.
 * An empty organization is a neutral empty state. A selected id that is
 * missing from a list that has other clients stays "Unknown client".
 */
export function clientSwitcherIdentity(
    clients: ClientSwitcherChoice[],
    selectedId: string | null,
): ClientSwitcherIdentity {
    if (clients.length === 0) {
        return { name: 'No clients yet', detail: '', empty: true };
    }
    const selected = clients.find(client => client.id === selectedId) ?? null;
    if (selected) return { name: selected.name, detail: selected.chip, empty: false };
    if (selectedId) return { name: 'Unknown client', detail: 'Not in this list', empty: false };
    return { name: 'No client', detail: 'Agency home', empty: false };
}
