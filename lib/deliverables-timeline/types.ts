import type { ContractMonth } from './months';
import type { ContentTerm } from './terms';

export const contentTypes = ['blog', 'service_page', 'product_page', 'about_page', 'faq', 'seo_optimization', 'other'] as const;
export const stages = ['brief', 'draft', 'approved', 'delivered', 'published', 'waived', 'unknown'] as const;
export type ContentType = typeof contentTypes[number];
export type Stage = typeof stages[number];

export const IMPORT_LABEL = 'Imported from the old sheet, Dec 10';

export interface TimelinePiece {
    id: string;
    contractMonthStart: string;
    title: string;
    contentType: ContentType;
    stage: Stage;
    origin: 'app' | 'import';
    sourceLabel: string | null;
    importedDate: string | null;
}

export interface TimelineMonth extends ContractMonth {
    owed: number | null;
    pieces: TimelinePiece[];
}

export interface Timeline {
    launch: string | null;
    today: string;
    firstTermFrom: string | null;
    hasPieces: boolean;
    months: TimelineMonth[];
    terms: ContentTerm[];
    settings: { publisher: 'team' | 'client' | null; publisherAssigneeId: string | null; paceFrom: string | null } | null;
}
