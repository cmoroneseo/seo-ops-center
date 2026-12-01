import { createHash } from 'node:crypto';
import { z } from 'zod';
import { highlightAnchor, validElementPath } from './mockup-anchors.mjs';
import { canonicalMockupText, sanitizeMockup } from './mockup-sanitize';

const viewport = z.enum(['desktop', 'mobile']);
const percent = z.number().min(0).max(100);
export const mockupCommentAnchor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pin'), viewport, xPct: percent, yPct: percent, selector: z.string().refine(validElementPath).nullish() }).strict(),
  z.object({
    kind: z.literal('highlight'), viewport: viewport.optional(), start: z.number().int().min(0).max(2147483647),
    end: z.number().int().min(1).max(2147483647), quote: z.string().min(1).max(1000),
  }).strict(),
]);
type MockupCommentAnchor = z.infer<typeof mockupCommentAnchor>;

export function mockupCommentRow(anchor?: MockupCommentAnchor, source?: string) {
  if (!anchor) return { anchor_kind: 'page' };
  if (anchor.kind === 'pin') {
    return {
      anchor_kind: 'pin', pin_target: 'design', mockup_viewport: anchor.viewport,
      mockup_x_pct: Number(anchor.xPct.toFixed(6)), mockup_y_pct: Number(anchor.yPct.toFixed(6)),
      mockup_selector: anchor.selector ?? null,
    };
  }
  if (source === undefined) return null;
  const text = canonicalMockupText(sanitizeMockup(source).body);
  const verified = highlightAnchor(text, anchor.start, anchor.end);
  if (!verified || verified.quote !== anchor.quote) return null;
  return {
    anchor_kind: 'highlight', mockup_viewport: anchor.viewport ?? null,
    range_start: verified.start, range_end: verified.end, quote: verified.quote,
    quote_hash: createHash('sha256').update(verified.quote).digest('hex'),
    quote_prefix: verified.prefix, quote_suffix: verified.suffix,
  };
}
