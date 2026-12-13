import { currentMonth, isDateString } from './months';

export interface ContentTerm {
    effectiveFrom: string;
    piecesPerMonth: number;
    supersededAt: string | null;
}

export function piecesOwed(terms: readonly ContentTerm[], monthStart: string): number | null {
    let selected: ContentTerm | undefined;
    for (const term of terms) {
        if (term.supersededAt === null && term.effectiveFrom <= monthStart
            && (!selected || term.effectiveFrom > selected.effectiveFrom)) selected = term;
    }
    return selected?.piecesPerMonth ?? null;
}

export function isTermEffectiveDate(launch: string | null, effectiveFrom: string): boolean {
    return !!launch && isDateString(effectiveFrom) && currentMonth(launch, effectiveFrom)?.start === effectiveFrom;
}
