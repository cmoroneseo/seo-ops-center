/**
 * Migration 157 soft-deletes staff comments (author only). Every staff surface
 * passes rows through here so deleted comments never render:
 * - a deleted reply is dropped;
 * - a deleted top-level comment is dropped unless it still has visible replies,
 *   in which case it becomes a content-free "Comment deleted" placeholder.
 * `mine` marks the actor's own staff comments, the only ones they may delete.
 */
export interface CommentVisibilityRow {
  id: string;
  parent_id: string | null;
  author_kind?: string | null;
  author_user_id?: string | null;
  deleted_at?: string | null;
  deleted_by?: string | null;
}

const REDACTED = {
  body: '', quote: null, quote_prefix: null, quote_suffix: null,
  suggested_text: null, suggested_image_key: null, suggestion_reply: null,
} as const;

export type VisibleComment<T> = Omit<T, 'deleted_at' | 'deleted_by' | 'author_user_id'> & { mine: boolean; deleted: boolean };

export function visibleComments<T extends CommentVisibilityRow>(rows: readonly T[], actor: string): VisibleComment<T>[] {
  const liveReplies = new Set(rows.filter(row => row.parent_id && !row.deleted_at).map(row => row.parent_id));
  const out: VisibleComment<T>[] = [];
  for (const row of rows) {
    if (row.deleted_at && (row.parent_id || !liveReplies.has(row.id))) continue;
    const rest = { ...row } as Record<string, unknown>;
    for (const key of ['deleted_at', 'deleted_by', 'author_user_id']) delete rest[key];
    const deleted = Boolean(row.deleted_at);
    const mine = !deleted && row.author_kind === 'staff' && !!actor && row.author_user_id === actor;
    const redacted = deleted ? Object.fromEntries(Object.keys(REDACTED).filter(key => key in rest).map(key => [key, REDACTED[key as keyof typeof REDACTED]])) : {};
    out.push({ ...rest, ...redacted, mine, deleted } as VisibleComment<T>);
  }
  return out;
}
