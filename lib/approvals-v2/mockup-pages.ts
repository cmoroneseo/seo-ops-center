import { isMockupKey, mockupPageHtml, mockupPageTitle, mockupPages, mockupPayloadSchema, type MockupPage, type MockupPayload } from './mockup';
import { mockupHtmlText } from './mockup-sanitize';

export function explicitMockupPageTitle(value: string) {
  const trimmed = value.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  const cleaned = mockupPageTitle(trimmed);
  if (!cleaned || (cleaned === 'Page' && !/^page$/i.test(trimmed))) return null;
  return cleaned;
}

export function withMockupPages(payload: MockupPayload): MockupPayload & { pages: MockupPage[] } {
  if (payload.pages?.length) return { ...payload, pages: payload.pages.map(page => ({ ...page })) };
  return { ...payload, pages: [{ id: 'page', title: 'Design', htmlKey: payload.htmlKey }] };
}

function syncRoot(payload: MockupPayload, pages: MockupPage[]): MockupPayload {
  return { ...payload, htmlKey: pages[0]?.htmlKey ?? payload.htmlKey, pages };
}

export function retitleMockupPage(payload: MockupPayload, pageId: string, title: string): MockupPayload | null {
  const cleaned = explicitMockupPageTitle(title);
  if (!cleaned) return null;
  const current = withMockupPages(payload);
  if (!current.pages.some(page => page.id === pageId)) return null;
  return syncRoot(payload, current.pages.map(page => page.id === pageId ? { ...page, title: cleaned } : page));
}

export function reorderMockupPages(payload: MockupPayload, pageIds: readonly string[]): MockupPayload | null {
  const current = withMockupPages(payload);
  if (pageIds.length !== current.pages.length || new Set(pageIds).size !== pageIds.length) return null;
  const byId = new Map(current.pages.map(page => [page.id, page]));
  const pages = pageIds.map(id => byId.get(id));
  if (pages.some(page => !page)) return null;
  return syncRoot(payload, pages as MockupPage[]);
}

export function removeMockupPage(payload: MockupPayload, pageId: string): MockupPayload | null {
  const current = withMockupPages(payload);
  if (current.pages.length < 2 || !current.pages.some(page => page.id === pageId)) return null;
  return syncRoot(payload, current.pages.filter(page => page.id !== pageId));
}

export function allocateMockupPageId(pages: readonly { id: string }[]) {
  const used = new Set(pages.map(page => page.id));
  if (!used.has('page')) return 'page';
  for (let index = 2; index < 100; index += 1) {
    const id = `page-${index}`;
    if (!used.has(id)) return id;
  }
  return null;
}

export function appendMockupPage(payload: MockupPayload, page: { title: string; htmlKey: string }): MockupPayload | null {
  const current = withMockupPages(payload);
  if (current.pages.length >= 8) return null;
  const title = explicitMockupPageTitle(page.title);
  const id = allocateMockupPageId(current.pages);
  if (!title || !id) return null;
  const folder = payload.htmlKey.split('/')[1];
  if (!page.htmlKey.split('/')[1] || page.htmlKey.split('/')[1] !== folder) return null;
  if (current.pages.some(existing => existing.htmlKey === page.htmlKey)) return null;
  return syncRoot(payload, [...current.pages, { id, title, htmlKey: page.htmlKey }]);
}

export interface MockupVersionRef {
  id: string;
  versionNo: number;
  payload: MockupPayload;
}

export interface MockupCommentLink {
  id: string;
  parent_id: string | null;
  version_id: string;
  mockup_page_id?: string | null;
}

function pageFile(payload: MockupPayload, pageId: string) {
  return mockupPageHtml(payload, pageId)?.htmlKey ?? null;
}

/** A comment stays with its page id when a later version still serves the same HTML file. */
export function mockupCommentOnPage(
  comment: Pick<MockupCommentLink, 'version_id' | 'mockup_page_id' | 'parent_id'>,
  selected: MockupVersionRef,
  source: MockupVersionRef | null,
  pageId: string,
) {
  if (comment.parent_id) return false;
  const selectedFile = pageFile(selected.payload, pageId);
  if (!selectedFile) return false;
  const multi = !!selected.payload.pages?.length;
  if (comment.version_id === selected.id) {
    if (multi) return comment.mockup_page_id === pageId;
    return !comment.mockup_page_id && pageId === (mockupPageHtml(selected.payload, pageId)?.id ?? pageId);
  }
  if (!source || source.id !== comment.version_id || !(source.versionNo < selected.versionNo)) return false;
  if (!comment.mockup_page_id) {
    return !source.payload.pages?.length && source.payload.htmlKey === selectedFile;
  }
  if (comment.mockup_page_id !== pageId) return false;
  return pageFile(source.payload, comment.mockup_page_id) === selectedFile;
}

export function mockupPageComments<T extends MockupCommentLink>(
  comments: readonly T[],
  versions: readonly MockupVersionRef[],
  selected: MockupVersionRef,
  pageId: string,
) {
  const byId = new Map(versions.map(version => [version.id, version]));
  byId.set(selected.id, selected);
  const roots = new Set(comments.filter(comment => mockupCommentOnPage(comment, selected, byId.get(comment.version_id) ?? null, pageId)).map(comment => comment.id));
  return comments.filter(comment => roots.has(comment.parent_id ?? comment.id));
}

export function mockupVersionRef(id: string, versionNo: number, payload: unknown): MockupVersionRef | null {
  const parsed = mockupPayloadSchema.safeParse(payload);
  if (!parsed.success || !Number.isInteger(versionNo)) return null;
  return { id, versionNo, payload: parsed.data };
}

/** Indexed text for every page in a multi-page packet, used to place packet-wide questions. */
export async function loadMockupPageTexts(
  payload: Pick<MockupPayload, 'htmlKey' | 'pages'>,
  org: string,
  current: { id: string; html: string | null },
  download: (key: string) => Promise<string | null>,
) {
  const pages = mockupPages(payload);
  const texts: Record<string, string> = {};
  if (current.html) texts[current.id] = mockupHtmlText(current.html);
  if (pages.length < 2) return texts;
  await Promise.all(pages.map(async page => {
    if (page.id === current.id) return;
    if (!isMockupKey(page.htmlKey, org, 'html')) return;
    const html = await download(page.htmlKey);
    if (html) texts[page.id] = mockupHtmlText(html);
  }));
  return texts;
}
