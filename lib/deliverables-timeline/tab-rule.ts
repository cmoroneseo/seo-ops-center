import type { ContentTerm } from './terms';

export function hasContentDeliverables(
    terms: readonly Pick<ContentTerm, 'piecesPerMonth' | 'supersededAt'>[],
    pieces: readonly unknown[],
): boolean {
    return pieces.length > 0 || terms.some(term => term.supersededAt === null && term.piecesPerMonth > 0);
}
