import type { ClientSetupInput, ClientSetupScope } from '../client-setup';
import type { ClientProject } from '../types';
import { canSwitchClientToDeliverables, deliverablesPlanHasGbp, validateDeliverablePlanLines, type DeliverablePlanLine } from './types';

export function newDeliverableLine(quantity = 1): DeliverablePlanLine {
    const id = globalThis.crypto?.randomUUID?.() ?? `line-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return { id, type: 'articles', quantity, cadence: 'monthly' };
}

export function initialDeliverableLines(scope?: ClientSetupScope): DeliverablePlanLine[] {
    if (scope?.mode === 'deliverables') return scope.deliverables ?? [];
    return [newDeliverableLine(scope && scope.contentPieces > 0 ? scope.contentPieces : 1)];
}

export function normalizeDeliverableLine({ label, ...line }: DeliverablePlanLine): DeliverablePlanLine {
    return label?.trim() ? { ...line, label: label.trim() } : line;
}

function deliverablesScope(lines: DeliverablePlanLine[]): ClientSetupScope {
    return {
        version: 1, mode: 'deliverables', hoursMode: 'allowance', contentPieces: 0,
        gbp: deliverablesPlanHasGbp(lines), gbpUsesSeoHours: false, listings: false, onboardingBudget: 'separate',
        deliverables: lines.map(normalizeDeliverableLine),
    };
}

/** Keep drafts for the other setup choices out of the saved scope. */
export function setupPlanFields(scope: ClientSetupScope, seoHours: number, lines: DeliverablePlanLine[]): Pick<ClientSetupInput, 'seoHours' | 'scope'> {
    switch (scope.mode) {
        case 'deliverables': return { seoHours: 0, scope: deliverablesScope(lines) };
        case 'monthly': return { seoHours, scope: { ...scope, targetDate: undefined } };
        case 'custom': return { seoHours, scope: { ...scope, contentPieces: 0, gbp: false, gbpUsesSeoHours: false, listings: false, hoursMode: 'committed' } };
    }
}

export function editDeliverablesFields(
    client: Pick<ClientProject, 'seoHours' | 'setupScope' | 'launchDate' | 'onboardingDate'>,
    lines: DeliverablePlanLine[],
    enabled: boolean,
): { error: string } | { seoHours: 0; blogsDuePerMonth: 0; setupScope: ClientSetupScope } {
    const saved = client.setupScope;
    if (saved?.mode !== 'deliverables' && (!enabled || !canSwitchClientToDeliverables(client))) {
        return { error: 'This client cannot switch to Deliverables.' };
    }
    // Keep the original scope reference when no line was edited, so the update can omit it.
    let setupScope: ClientSetupScope;
    if (saved?.mode !== 'deliverables') {
        setupScope = deliverablesScope(lines);
    } else if (!enabled || lines === saved.deliverables) {
        setupScope = saved;
    } else {
        setupScope = { ...saved, gbp: deliverablesPlanHasGbp(lines), deliverables: lines.map(normalizeDeliverableLine) };
    }
    const error = enabled && validateDeliverablePlanLines(setupScope.deliverables);
    if (error) return { error };
    return { seoHours: 0, blogsDuePerMonth: 0, setupScope };
}

export function defaultSwitchBackContentPieces(lines: readonly DeliverablePlanLine[]): number {
    return lines.reduce((total, line) => line.type === 'articles' ? total + line.quantity : total, 0);
}

export interface SwitchBackInput {
    mode: 'monthly' | 'custom';
    seoHours: number;
    contentPieces: number;
    confirmed: boolean;
}

/** Replace the scope in one client update. Migration 192 retires the old plan lines. */
export function switchBackScopeFields(
    client: Pick<ClientProject, 'setupScope'>,
    { mode, seoHours, contentPieces, confirmed }: SwitchBackInput,
    enabled: boolean,
): { error: string } | {
    setupScope: ClientSetupScope;
    seoHours: number;
    blogsDuePerMonth: 0;
    engagementModel: 'Retainer' | 'Campaign';
} {
    if (!enabled || client.setupScope?.mode !== 'deliverables') return { error: 'This client cannot switch off Deliverables.' };
    if (mode !== 'monthly' && mode !== 'custom') return { error: 'Choose Monthly or Custom.' };
    if (confirmed !== true) return { error: 'Confirm the switch off Deliverables before saving.' };
    if (!Number.isFinite(seoHours) || seoHours < 0 || seoHours > 9999) return { error: 'Hours must be between 0 and 9,999.' };
    if (!Number.isInteger(contentPieces) || contentPieces < 0 || contentPieces > 999) {
        return { error: 'Content pieces must be a whole number between 0 and 999.' };
    }
    if (mode === 'monthly' && seoHours === 0 && contentPieces === 0) {
        return { error: 'Enter monthly SEO hours or content pieces to include at least one service.' };
    }
    return {
        seoHours,
        blogsDuePerMonth: 0,
        engagementModel: mode === 'monthly' ? 'Retainer' : 'Campaign',
        setupScope: {
            version: 1, mode, hoursMode: 'committed', onboardingBudget: 'separate',
            contentPieces: mode === 'monthly' ? contentPieces : 0,
            gbp: false, gbpUsesSeoHours: false, listings: false,
        },
    };
}
