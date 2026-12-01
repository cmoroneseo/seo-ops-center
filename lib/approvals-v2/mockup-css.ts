import postcss from 'postcss';

// CSS escapes can hide resource-bearing tokens. Normalize them for inspection
// and fail closed on escaped resource functions instead of rewriting ambiguously.
function cssTokens(value: string) {
  return value.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|[\t\n\f\r ])?|([^\n\r\f]))|\/\*[\s\S]*?\*\//gi,
    (_, hex: string | undefined, character: string | undefined) => {
      if (!hex) return character ?? '';
      const point = Number.parseInt(hex, 16);
      return point && point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd';
    });
}

const mediaData = /^data:(?:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml|bmp|x-icon)|font\/(?:woff2?|ttf|otf)|application\/(?:font-woff|x-font-ttf|vnd.ms-fontobject)|(?:audio|video)\/[a-z0-9.+-]+)(?:;[a-z0-9=._+-]+)*,/i;
export function isMockupMediaData(value: string) {
  return mediaData.test(value.trim());
}

function safeValue(value: string) {
  // Match CSS strings first: generated content is text, not a resource.
  const normalized = cssTokens(value);
  if (normalized !== value && /(?:url|src|image|image-set|expression)\s*\(/i.test(normalized)) return false;
  const tokens = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|([a-z-][a-z0-9-]*)\s*\(/gi;
  for (const token of value.matchAll(tokens)) {
    const name = token[1]?.toLowerCase();
    if (!name) continue;
    if (['image', 'image-set', '-webkit-image-set', 'src', 'expression'].includes(name)) return false;
    if (name !== 'url') continue;
    const remainder = value.slice(token.index! + token[0].length);
    const url = /^\s*(?:"([^"]*)"|'([^']*)'|([^\s)'"]+))\s*\)/.exec(remainder);
    if (!url || !isMockupMediaData(url[1] ?? url[2] ?? url[3])) return false;
  }
  return true;
}

const styleRules = new Set(['media', 'supports', 'layer', 'container', 'scope', 'starting-style', 'keyframes', '-webkit-keyframes', 'font-face', 'property', 'page']);

export function sanitizeMockupCss(css: string, inline = false, depth = 0): string {
  try {
    const root = postcss.parse(inline ? 'x{' + css + '}' : css);
    if (inline && (root.nodes.length !== 1 || root.first?.type !== 'rule'
      || root.first.nodes.some(node => node.type !== 'decl' && node.type !== 'comment'))) return '';
    root.walkComments(comment => { comment.remove(); });
    // The copy renders in a closed shadow root in the app origin. Selectors that
    // reach the host or across shadow boundaries are dropped server-side.
    root.walkRules(rule => {
      if (/:host|::?slotted|::?part\b|::?cue\b/i.test(cssTokens(rule.selector))) rule.remove();
    });
    root.walkAtRules(rule => {
      const name = rule.name.toLowerCase();
      if (name === 'import') {
        // Inline self-contained imports so CSSOM can adapt their viewport rules
        // as well. Limit nesting and skip external or conditional imports.
        const asset = /^(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s)'"]+))\s*\)?$/.exec(rule.params);
        const contents = asset && depth < 3 ? dataStylesheet(asset[1] ?? asset[2] ?? asset[3], depth + 1) : '';
        if (contents) rule.replaceWith(...postcss.parse(contents).nodes);
        else rule.remove();
      } else if (!styleRules.has(name) || !safeValue(rule.params)) rule.remove();
      else delete rule.raws.params;
    });
    root.walkDecls(declaration => {
      if (['behavior', '-moz-binding'].includes(cssTokens(declaration.prop).toLowerCase())
        || !safeValue(declaration.value)) {
        declaration.remove();
        return;
      }
      delete declaration.raws.value;
      // Use a stable reference for viewport units in a full-document iframe.
      // Other tokens (strings, URLs, identifiers) retain their authored values.
      declaration.value = declaration.value.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|url\([^)]*\)|(?<![\w.-])([+-]?(?:\d+\.?\d*|\.\d+))([sld]?v(?:h|w|min|max))\b/gi,
        (token, amount: string | undefined, unit: string | undefined) => {
          if (!amount || !unit) return token;
          return 'calc(' + Number(amount) + ' * var(--approval-mockup-v' + unit.toLowerCase().split('v')[1] + '))';
        });
    });
    if (inline && root.first?.type === 'rule') return root.first.nodes.map(node => node.toString()).join(';');
    return root.toString().replace(/<\/style/gi, '\\3c /style');
  } catch {
    return '';
  }
}

export function dataStylesheet(value: string, depth = 0) {
  const match = /^data:text\/css(?:;charset=utf-8)?(;base64)?,([\s\S]*)$/i.exec(value.trim());
  if (!match) return '';
  try {
    const css = match[1] ? Buffer.from(match[2], 'base64').toString('utf8') : decodeURIComponent(match[2]);
    return sanitizeMockupCss(css, false, depth);
  } catch {
    return '';
  }
}
