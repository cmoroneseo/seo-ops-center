export type MockupViewport = 'desktop' | 'mobile';
export interface MockupPoint { x: number; y: number }
export interface MockupSize { width: number; height: number }
export interface HighlightAnchor { start: number; end: number; quote: string; prefix: string; suffix: string }
export const viewportWidths: Record<MockupViewport, number>;
export function pointToPercent(point: MockupPoint, size: MockupSize): { xPct: number; yPct: number };
export function percentToPoint(point: { xPct: number; yPct: number }, size: MockupSize): MockupPoint;
export function elementPath(element: Element, root: Element): string | null;
export function resolveElementPath(root: Element, path: unknown): Element | null;
export function validElementPath(path: unknown): path is string;
export function highlightAnchor(text: string, start: number, end: number): HighlightAnchor | null;
export function reanchorHighlight(text: string, anchor: HighlightAnchor): Pick<HighlightAnchor, 'start' | 'end'> | null;
export function indexMockupText<Node>(root: Node, children: (node: Node) => ArrayLike<Node>, textValue: (node: Node) => string | null): {
  text: string;
  entries: { node: Node; start: number; end: number }[];
};
export function commentShortcut(event: KeyboardEvent, mode: string, canWrite: boolean): 'pin' | 'browse' | null;
export function numberedComments<T extends { id: string; created_at: string; parent_id: string | null; anchor_kind: string }>(comments: T[]): (T & { number: number | null })[];
export function matchesComment(comment: { resolved_at: string | null; anchor_kind: string }, filters: { status: string; kind: string }): boolean;
export function selectComment(comment: { id: string; resolved_at: string | null; mockup_viewport?: MockupViewport | null }, viewport: MockupViewport): {
  id: string; status: 'open' | 'resolved'; viewport: MockupViewport;
};
export function otherViewport(comment: { mockup_viewport?: MockupViewport | null }, viewport: MockupViewport): MockupViewport | null;
export function viewportLabel(viewport: MockupViewport): 'Desktop' | 'Mobile';
export function questionNeedsAttention(question: { visibility?: string; addressed?: boolean; answer?: { kind?: string } | null } | null | undefined): boolean;
export function questionVisibleOnPage(
  question: { mockupPageId?: string | null; visibility?: string } | null | undefined,
  pageId: string | null | undefined,
  currentText?: string,
  packetTexts?: Record<string, string> | null,
): boolean;
export function enclosingFaq(node: Element | null | undefined, root?: Element | null): {
  item: Element; header: Element; trigger: Element | null; panel: Element; kind: string; collapsed: boolean;
} | null;
export function highlightClipInfo(
  node: Element | null | undefined,
  rect: { left: number; top: number; right: number; bottom: number; width?: number; height?: number } | null | undefined,
  root?: Element | null,
  read?: (node: Element) => { style?: Record<string, string>; rect?: { left: number; top: number; right: number; bottom: number; width: number; height: number } },
): { clipped: boolean; faq: ReturnType<typeof enclosingFaq> };
export function openPageQuestionCounts(
  pages: readonly { id: string }[],
  questions: readonly { mockupPageId?: string | null; visibility?: string; addressed?: boolean; answer?: { kind?: string } | null }[],
): Record<string, number>;
