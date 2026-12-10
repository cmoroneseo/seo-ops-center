import type { createAdminClient } from './admin.ts';
import type { BlockerType, GateWarning, Station, StationPatch } from '../stations/line.ts';

type AdminClient = ReturnType<typeof createAdminClient>;

export interface StationScope {
    organizationId: string;
    clientId: string;
}

interface StationStateRow {
    client_id: string;
    organization_id: string;
    station: Station | null;
    owner: string | null;
    due_date: string | null;
    entered_at: string | null;
    blocker_type: BlockerType | null;
    blocker_text: string | null;
    updated_at: string;
    created_at: string;
}

interface StationTransitionRow {
    id: string;
    organization_id: string;
    client_id: string;
    from_station: Station | null;
    to_station: Station;
    actor: string;
    note: string | null;
    gate_warnings: GateWarning[];
    created_at: string;
}

interface MoveInput {
    fromStation: Station | null;
    toStation: Station;
    actor: string;
    note: string | null;
    gateWarnings: GateWarning[];
}

export interface StationStore {
    read(scope: StationScope): Promise<{ state: ReturnType<typeof rowToState> | null; transitions: ReturnType<typeof rowToTransition>[] }>;
    currentStation(scope: StationScope): Promise<Station | null>;
    move(scope: StationScope, input: MoveInput): Promise<{ state: ReturnType<typeof rowToState>; transition: ReturnType<typeof rowToTransition> }>;
    patch(scope: StationScope, patch: StationPatch): Promise<ReturnType<typeof rowToState>>;
}

function rowToState(row: StationStateRow) {
    return {
        clientId: row.client_id,
        organizationId: row.organization_id,
        station: row.station,
        owner: row.owner,
        dueDate: row.due_date,
        enteredAt: row.entered_at,
        blockerType: row.blocker_type,
        blockerText: row.blocker_text,
        updatedAt: row.updated_at,
        createdAt: row.created_at,
    };
}

function rowToTransition(row: StationTransitionRow) {
    return {
        id: row.id,
        organizationId: row.organization_id,
        clientId: row.client_id,
        fromStation: row.from_station,
        toStation: row.to_station,
        actor: row.actor,
        note: row.note,
        gateWarnings: row.gate_warnings,
        createdAt: row.created_at,
    };
}

export async function stationClientInScope(admin: AdminClient, { organizationId, clientId }: StationScope): Promise<boolean> {
    const { data, error } = await admin.from('clients').select('id')
        .eq('organization_id', organizationId).eq('id', clientId).maybeSingle();
    if (error) throw error;
    return data !== null;
}

export function createStationStore(admin: AdminClient): StationStore {
    function stateQuery({ organizationId, clientId }: StationScope, columns: string) {
        return admin.from('client_station_state').select(columns)
            .eq('organization_id', organizationId).eq('client_id', clientId).maybeSingle();
    }

    return {
        async read(scope) {
            const [state, history] = await Promise.all([
                stateQuery(scope, '*').returns<StationStateRow | null>(),
                admin.from('client_station_transitions').select('*')
                    .eq('organization_id', scope.organizationId).eq('client_id', scope.clientId)
                    .order('created_at', { ascending: false }).limit(50).returns<StationTransitionRow[]>(),
            ]);
            if (state.error) throw state.error;
            if (history.error) throw history.error;
            return { state: state.data ? rowToState(state.data) : null, transitions: history.data.map(rowToTransition) };
        },
        async currentStation(scope) {
            const { data, error } = await stateQuery(scope, 'station').returns<Pick<StationStateRow, 'station'> | null>();
            if (error) throw error;
            return data?.station ?? null;
        },
        async move(scope, input) {
            const { data, error } = await admin.rpc('move_client_station', {
                p_organization_id: scope.organizationId,
                p_client_id: scope.clientId,
                p_to_station: input.toStation,
                p_actor: input.actor,
                p_note: input.note,
                p_gate_warnings: input.gateWarnings,
                p_expected_from_station: input.fromStation,
            });
            if (error) throw error;
            const result = data as { state: StationStateRow; transition: StationTransitionRow };
            return { state: rowToState(result.state), transition: rowToTransition(result.transition) };
        },
        async patch(scope, patch) {
            const { data, error } = await admin.rpc('update_client_station_details', {
                p_organization_id: scope.organizationId,
                p_client_id: scope.clientId,
                p_patch: {
                    owner: patch.owner,
                    due_date: patch.dueDate,
                    blocker_type: patch.blockerType,
                    blocker_text: patch.blockerText,
                },
            });
            if (error) throw error;
            return rowToState(data as StationStateRow);
        },
    };
}
