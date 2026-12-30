import type { SupabaseClient } from '@supabase/supabase-js';
import { isDateString, pacificToday } from '@/lib/deliverables-timeline/months';
import { readPages } from '@/lib/deliverables-timeline/paged-read';
import { createClient } from '@/lib/supabase/client';
import { getCommitments } from '@/lib/supabase/commitments';
import { getOrganizationMembers } from '@/lib/supabase/organizations';
import type { ClientProject, DeliverableCommitment, Task } from '@/lib/types';
import {
    deliverablesPlanMonthBounds, monthPeriodKey, quarterPeriodKey, type DeliverablePlanPiece,
} from './tracking';
import {
    ensureDeliverablesPlanPieces, readDeliverablesPlanPieces, readPastOpenDeliverablesPlanPieces,
} from './tracking-db';

export type PlanClient = Pick<ClientProject, 'id' | 'clientName' | 'organizationId' | 'status' | 'setupScope' | 'launchDate' | 'onboardingDate'>;
export type PlanTaskOption = Pick<Task, 'id' | 'title' | 'status'>;
export type PlanOwner = { id: string; name: string };

export type DeliverablesPlanPeriodData = {
    db: SupabaseClient;
    pieces: DeliverablePlanPiece[];
    commitments: DeliverableCommitment[];
    owners: PlanOwner[];
    tasks: PlanTaskOption[] | null;
    pastOpenPieces: DeliverablePlanPiece[];
    date: string;
};

export type LoadDeliverablesPlanPeriod = (
    client: Pick<PlanClient, 'id' | 'organizationId' | 'launchDate' | 'onboardingDate'>,
    date: string,
    readOnly: boolean,
    options?: { pastOpen?: boolean },
) => Promise<DeliverablesPlanPeriodData>;

const rosters = new Map<string, Promise<PlanOwner[]>>();

export function loadDeliverablesPlanOwners(org: string) {
    const pending = rosters.get(org);
    if (pending) return pending;
    const request = getOrganizationMembers(org)
        .then(members => members.filter(member => member.role !== 'viewer')
            .map(({ userId, user }) => ({ id: userId, name: user.fullName || user.email })))
        .finally(() => rosters.delete(org));
    rosters.set(org, request);
    return request;
}

export function clampDeliverablesPlanMonth(month: string, minMonth: string, maxMonth: string) {
    if (!isDateString(month + '-01') || month > maxMonth) return maxMonth;
    return month < minMonth ? minMonth : month;
}

export const loadDeliverablesPlanPeriod: LoadDeliverablesPlanPeriod = async (client, date, readOnly, options) => {
    const db = createClient();
    if (!db) throw new Error('Tracking unavailable.');
    const commitmentsRequest = getCommitments(client.organizationId, { clientId: client.id, throwOnError: true });
    if (readOnly) {
        const [commitments, pieces, owners, pastOpenPieces] = await Promise.all([
            commitmentsRequest,
            readDeliverablesPlanPieces(db, client.id, [monthPeriodKey(date), quarterPeriodKey(date), 'one_time']),
            loadDeliverablesPlanOwners(client.organizationId).catch(() => []),
            options?.pastOpen ? readPastOpenDeliverablesPlanPieces(db, client.id, date).catch(() => []) : Promise.resolve([]),
        ]);
        return { db, pieces, commitments, owners, tasks: [], pastOpenPieces, date };
    }

    const [commitments, owners, tasks] = await Promise.all([
        commitmentsRequest,
        loadDeliverablesPlanOwners(client.organizationId),
        readPages<PlanTaskOption>((from, to) => db.from('tasks').select('id, title, status')
            .eq('client_id', client.id).order('title').order('id').range(from, to)).catch(() => null),
    ]);
    const { minMonth, maxMonth } = deliverablesPlanMonthBounds(client, commitments, pacificToday());
    const referenceDate = clampDeliverablesPlanMonth(date.slice(0, 7), minMonth, maxMonth) + '-01';
    const [pieces, pastOpenPieces] = await Promise.all([
        ensureDeliverablesPlanPieces(db, client.id, referenceDate),
        readPastOpenDeliverablesPlanPieces(db, client.id, referenceDate),
    ]);
    return { db, pieces, commitments, owners, tasks, pastOpenPieces, date: referenceDate };
};
