import type { CommitmentCadence, DeliverableType } from '../types';

export const deliverableLineLabels = {
    articles: 'Articles',
    page_improvements: 'Page improvements',
    gbp_upkeep: 'GBP upkeep',
    reviews: 'Reviews',
    technical_checks: 'Technical checks',
    other: 'Other',
} as const;

export const deliverableCadenceLabels: Record<CommitmentCadence, string> = {
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    one_time: 'One-time',
};

export const deliverablePlanTiers = ['foundation', 'momentum', 'empire', 'custom'] as const;
export type DeliverablePlanTier = typeof deliverablePlanTiers[number];
export type DeliverableLineType = keyof typeof deliverableLineLabels;

export interface DeliverablePlanLine {
    id: string;
    type: DeliverableLineType;
    label?: string;
    quantity: number;
    cadence: CommitmentCadence;
}

const commitmentTypes: Record<DeliverableLineType, DeliverableType> = {
    articles: 'Content',
    page_improvements: 'Content',
    gbp_upkeep: 'GBP',
    reviews: 'Other',
    technical_checks: 'Other',
    other: 'Other',
};

export function lineToCommitment(line: DeliverablePlanLine) {
    return {
        type: commitmentTypes[line.type],
        subtype: line.type,
        title: line.label?.trim() || deliverableLineLabels[line.type],
    };
}

/** Mirror validate_deliverables_plan_lines, including Postgres character lengths. */
export function validateDeliverablePlanLines(lines: unknown): string | null {
    if (!Array.isArray(lines) || lines.length < 1 || lines.length > 50) return 'Choose between 1 and 50 deliverables.';
    const ids = new Set<string>();
    for (const line of lines) {
        if (!line || typeof line !== 'object' || Array.isArray(line)) return 'Invalid deliverable line.';
        const { id, type, label, quantity, cadence } = line;
        if (typeof id !== 'string' || !id || id !== id.trim() || [...id].length > 80 || ids.has(id)) {
            return 'Each deliverable needs a unique ID of 1 to 80 characters.';
        }
        ids.add(id);
        if (typeof type !== 'string' || !Object.hasOwn(deliverableLineLabels, type)) return 'Choose a deliverable type.';
        if (label !== undefined && (typeof label !== 'string' || label !== label.trim() || [...label].length > 120)) {
            return 'Use a label of at most 120 characters without leading or trailing spaces.';
        }
        if (type === 'other' && !label) return 'Enter a label for Other.';
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) return 'Quantity must be a whole number between 1 and 999.';
        if (typeof cadence !== 'string' || !Object.hasOwn(deliverableCadenceLabels, cadence)) return 'Choose a deliverable cadence.';
    }
    return null;
}

export function deliverablesPlanHasGbp(lines: readonly DeliverablePlanLine[]): boolean {
    return lines.some(line => line.type === 'gbp_upkeep');
}

export function canSwitchClientToDeliverables(client: {
    seoHours: number | null;
    setupScope?: { mode: string } | null;
    launchDate?: string | null;
    onboardingDate?: string | null;
}): boolean {
    return client.setupScope != null && client.setupScope.mode !== 'deliverables'
        && (client.seoHours === null || client.seoHours === 0)
        && Boolean(client.launchDate || client.onboardingDate);
}
