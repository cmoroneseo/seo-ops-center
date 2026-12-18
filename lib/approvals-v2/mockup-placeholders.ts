import { load } from 'cheerio';
import { mockupBucket, mockupPages, validMockupHtmlDownload, type MockupPayload } from './mockup';

const pageIdPattern = /^[a-z0-9][a-z0-9-]{0,39}$/;
const bracket = /\[([^\[\]\r\n]{1,160})\]/g;

const knownQuestions: Record<string, string> = {
  HOURS: 'What are your business hours?',
  'RESPONSE TIME': 'What is your typical response time?',
  MAP: 'Where should we show the map?',
  YEAR: 'What year should we use?',
  'BUSINESS NAME': 'What is your business name?',
  PHONE: 'What phone number should we show?',
  EMAIL: 'What email address should we show?',
  ADDRESS: 'What address should we show?',
};

export interface PlaceholderFinding {
  placeholder: string;
  prompt: string;
  context: string;
  mockupPageId: string;
}

export function questionForPlaceholder(placeholder: string) {
  const inner = placeholder.slice(1, -1).replace(/\s+/g, ' ').trim();
  const confirm = /^CONFIRM:\s*(.*)$/.exec(inner);
  if (confirm) {
    const detail = confirm[1].trim();
    return detail ? `Please confirm: ${detail}` : 'Please confirm this detail.';
  }
  const known = knownQuestions[inner.toUpperCase()];
  if (known) return known;
  if (inner.includes('$')) return `What price should we show for ${placeholder}?`;
  return `What should we put for ${placeholder}?`;
}

export function canonicalPlaceholder(inner: string) {
  const text = inner.replace(/\s+/g, ' ').trim();
  const confirm = /^confirm\s*:\s*(.*)$/i.exec(text);
  if (confirm) return `[CONFIRM: ${confirm[1].trim()}]`;
  // Mixed-case blanks and prices stay as written so a highlight can find them on the page.
  if (text.includes('$') || text !== text.toUpperCase()) return `[${text}]`;
  return `[${text.toUpperCase()}]`;
}

function isCssTokenOrIndex(text: string) {
  if (/^\d+$/.test(text)) return true;
  if (/^[.#]/.test(text)) return true;
  return /^[a-z][\w:-]*$/.test(text);
}

/** Mixed-case blanks are prices, or phrases long enough that they are not a link label. */
function isMixedBlank(text: string) {
  if (!/[A-Za-z]/.test(text) || text === text.toLowerCase()) return false;
  if (text.includes('$')) return true;
  const words = text.split(' ').filter(Boolean);
  if (/[,;]/.test(text)) return words.length >= 2 && words.some(word => /[A-Za-z]/.test(word));
  return words.length >= 4;
}

function isPlaceholder(raw: string) {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text.length < 2 || text.length > 160) return false;
  if (/[<>{}=\\`]/.test(text)) return false;
  if (isCssTokenOrIndex(text)) return false;
  if (/^confirm\s*:/i.test(text)) return /[A-Za-z]/.test(text.replace(/^confirm\s*:/i, ''));
  if (text.includes('$') && /[A-Za-z]/.test(text)) return true;
  if (isMixedBlank(text)) return true;
  if (text !== text.toUpperCase() || !/[A-Z]/.test(text)) return false;
  return /^[A-Z0-9][A-Z0-9 $,'’./:+&?-]*$/.test(text);
}

function snippet(text: string, start: number, end: number) {
  const before = text.slice(Math.max(0, start - 48), start).replace(/\s+/g, ' ').trim();
  const middle = text.slice(start, end).replace(/\s+/g, ' ').trim();
  const after = text.slice(end, end + 48).replace(/\s+/g, ' ').trim();
  return [before, middle, after].filter(Boolean).join(' ').slice(0, 180);
}

function visibleCopy(html: string) {
  const $ = load(/<body[\s>]/i.test(html) ? html : `<body>${html}</body>`, { scriptingEnabled: false });
  $('script, style, noscript, template, svg, head, code, pre, kbd, samp').remove();
  const root = $('body');
  const chunks: string[] = [];
  root.find('*').addBack().contents().each((_, node) => {
    if (node.type === 'text' && node.data?.trim()) chunks.push(node.data);
  });
  root.find('[alt], [aria-label]').each((_, element) => {
    const alt = $(element).attr('alt');
    const label = $(element).attr('aria-label');
    if (alt?.trim()) chunks.push(alt);
    if (label?.trim()) chunks.push(label);
  });
  return chunks.join('\n');
}

/** Visible bracket placeholders on one page. CSS, scripts, and code samples are skipped. */
export function scanPlaceholderHtml(html: string, mockupPageId: string): PlaceholderFinding[] {
  if (!pageIdPattern.test(mockupPageId)) return [];
  const text = visibleCopy(html);
  const seen = new Set<string>();
  const findings: PlaceholderFinding[] = [];
  for (const match of text.matchAll(bracket)) {
    const inner = match[1] ?? '';
    if (!isPlaceholder(inner)) continue;
    const start = match.index ?? 0;
    if (text[start + match[0].length] === '(') continue;
    const placeholder = canonicalPlaceholder(inner);
    if (placeholder.length > 162 || seen.has(placeholder) || findings.length >= 40) continue;
    seen.add(placeholder);
    findings.push({
      placeholder,
      prompt: questionForPlaceholder(placeholder).slice(0, 500),
      context: snippet(text, start, start + match[0].length),
      mockupPageId,
    });
  }
  return findings;
}

type PlaceholderAdmin = {
  storage: {
    from: (bucket: string) => {
      download: (key: string) => PromiseLike<{ data: Blob | null; error: { message?: string } | null }>;
    };
  };
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
};

/** Read stored page HTML and record new placeholders. Existing questions are left as staff curated them. */
export async function recordMockupPlaceholders(
  admin: PlaceholderAdmin,
  actor: string,
  requestId: string,
  pages: readonly { id: string; htmlKey: string }[],
) {
  const findings: PlaceholderFinding[] = [];
  for (const page of pages) {
    try {
      const download = await admin.storage.from(mockupBucket).download(page.htmlKey);
      const file = download.data;
      if (download.error || !file || !validMockupHtmlDownload(file)) continue;
      findings.push(...scanPlaceholderHtml(await file.text(), page.id));
    } catch {
      continue;
    }
  }
  if (!findings.length) return { ok: true, inserted: 0 };
  const saved = await admin.rpc('sync_mockup_placeholders', {
    p_actor: actor,
    p_request_id: requestId,
    p_findings: findings.map(finding => ({
      mockupPageId: finding.mockupPageId,
      placeholder: finding.placeholder,
      context: finding.context,
      prompt: finding.prompt,
    })),
    p_now: new Date().toISOString(),
  });
  return saved.data;
}

export function placeholderPages(payload: MockupPayload) {
  return mockupPages(payload).map(page => ({ id: page.id, htmlKey: page.htmlKey }));
}
