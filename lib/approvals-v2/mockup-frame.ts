/** Pages to keep mounted: the open page and its neighbors. Anything else is cancelled. */
export function planMockupFrames(pageIds: readonly string[], activeId: string) {
  const index = pageIds.indexOf(activeId);
  const at = index < 0 ? 0 : index;
  const active = pageIds[at] ?? activeId;
  const mount = [pageIds[at - 1], active, pageIds[at + 1]].filter((id): id is string => !!id);
  return { active, mount: [...new Set(mount)] };
}

/** Drop cached frames that are no longer mounted so a jump does not keep fetching them. */
export function retainFrameCache<T>(cache: Readonly<Record<string, T>>, mount: readonly string[]) {
  const next: Record<string, T> = {};
  for (const id of mount) if (Object.prototype.hasOwnProperty.call(cache, id)) next[id] = cache[id];
  return next;
}

export function nextMockupPageId(pageIds: readonly string[], activeId: string) {
  const index = pageIds.indexOf(activeId);
  if (index < 0 || index >= pageIds.length - 1) return null;
  return pageIds[index + 1];
}

export function loadVisitedPages(stored: string | null, allowed: readonly string[], initial: string) {
  let parsed: unknown = [];
  try { parsed = JSON.parse(stored ?? '[]'); } catch { parsed = []; }
  const ids = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  return rememberVisitedPage(ids, initial, allowed);
}

export function rememberVisitedPage(current: readonly string[], pageId: string, allowed: readonly string[]) {
  const next = current.includes(pageId) ? [...current] : [...current, pageId];
  const keep = new Set(allowed);
  return next.filter(id => keep.has(id));
}
