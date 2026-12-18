import { load } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { dataStylesheet, isMockupMediaData, sanitizeMockupCss } from './mockup-css';
import { indexMockupText } from './mockup-anchors.mjs';

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeMockupMarkup = (value: string) => value.replace(/[&<>"']/g, character => entities[character]);

const htmlTags = new Set(('a abbr address area article aside audio b bdi bdo blockquote br button caption cite code col colgroup data dd del details dfn dialog div dl dt em fieldset figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins kbd label legend li main mark menu meter nav ol optgroup option p picture pre progress q rp rt ruby s samp section select small source span strong sub summary sup table tbody td textarea tfoot th thead time tr track u ul var video wbr').split(' '));
const svgTags = new Set(('svg g defs desc title symbol use image path rect circle ellipse line polyline polygon text tspan textPath linearGradient radialGradient stop pattern clipPath mask marker filter feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence').split(' '));
const discard = new Set(('script iframe frame frameset object embed portal template noscript noembed noframes base meta link xmp plaintext foreignobject animate animatemotion animatetransform set discard canvas').split(' '));
const voidTags = new Set('area br col hr img input source track wbr'.split(' '));
const commonAttrs = new Set(('id class title lang dir hidden inert role tabindex style width height align valign bgcolor border cellpadding cellspacing colspan rowspan scope span alt type name value placeholder checked selected disabled readonly multiple size min max step maxlength rows cols open reversed start datetime loading decoding controls muted loop playsinline preload part slot').split(' '));
const svgAttrs = new Set(('viewbox preserveaspectratio x y x1 x2 y1 y2 cx cy r rx ry d points transform fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity opacity clip-rule clip-path mask filter offset stop-color stop-opacity color vector-effect gradientunits gradienttransform spreadmethod patternunits patterncontentunits patterntransform maskunits maskcontentunits clippathunits markerwidth markerheight refx refy orient markerunits marker-start marker-mid marker-end text-anchor dominant-baseline dx dy rotate textlength lengthadjust font-family font-size font-weight letter-spacing filterunits primitiveunits in in2 result stddeviation flood-color flood-opacity mode operator values type slope intercept amplitude exponent tablevalues radius scale xchannelselector ychannelselector basefrequency numoctaves seed stitchtiles').split(' '));
const svgNamespace = 'http://www.w3.org/2000/svg';

function activeProtocol(value: string) {
  const protocol = value.trim().toLowerCase();
  // Image, font, and media data URLs are the only data: values the preview keeps.
  if (isMockupMediaData(protocol)) return false;
  return protocol.startsWith('javascript:') || protocol.startsWith('vbscript:') || protocol.startsWith('data:');
}

/** An SVG image still carries a script, a noscript block, or an inline handler. */
function svgHasActiveContent(source: string) {
  const $ = load(source.replace(/\0/g, '\ufffd'), { scriptingEnabled: false });
  let active = false;
  $('*').each((_, element) => {
    if (element.type !== 'tag') return;
    const name = element.name.toLowerCase();
    if (name === 'script' || name === 'noscript') active = true;
    for (const [attr, attrValue] of Object.entries(element.attribs ?? {})) {
      if (attr.toLowerCase().startsWith('on') || activeProtocol(attrValue)) active = true;
    }
  });
  return active;
}

/** Drop scripts inside SVG image data so a sandboxed frame never parses an inline handler. */
export function sanitizeSvgDataUrl(value: string, depth = 0) {
  if (depth > 1) return '';
  const match = /^data:image\/svg\+xml((?:;[a-z0-9=_:+.-]+)*),([\s\S]*)$/i.exec(value.trim());
  if (!match) return value;
  const base64 = /;base64/i.test(match[1]);
  let svg: string;
  try {
    svg = base64 ? Buffer.from(match[2], 'base64').toString('utf8') : decodeURIComponent(match[2]);
  } catch {
    return '';
  }
  if (!svgHasActiveContent(svg)) return value;
  const cleaned = sanitizeMockup(svg, depth + 1);
  const markup = cleaned.styles + cleaned.body;
  if (!markup) return '';
  return `data:image/svg+xml;base64,${Buffer.from(markup, 'utf8').toString('base64')}`;
}

function safeAttributes(element: Element, depth: number) {
  const svg = element.namespace === svgNamespace;
  return Object.entries(element.attribs).flatMap(([name, value]) => {
    const key = name.toLowerCase();
    const tag = element.name;
    let safe = value;
    // Never copy namespaced attributes, arbitrary attributes, event handlers, or navigation URLs.
    if (element['x-attribsPrefix']?.[name] || key.startsWith('on')) return [];
    if (key === 'style') safe = sanitizeMockupCss(value, true);
    else if (key === 'src' && ['img', 'audio', 'video', 'source'].includes(tag)
      || key === 'poster' && tag === 'video'
      || key === 'href' && svg && tag === 'image') {
      if (!isMockupMediaData(value)) return [];
      if (/^data:image\/svg\+xml/i.test(value.trim())) {
        safe = sanitizeSvgDataUrl(value, depth);
        if (!safe || !isMockupMediaData(safe)) return [];
      }
    } else if (key === 'href' && svg && ['use', 'textPath', 'linearGradient', 'radialGradient', 'pattern'].includes(tag)) {
      if (!/^#[\w:.-]+$/.test(value)) return [];
    } else if (key === 'srcset' && ['img', 'source'].includes(tag)) {
      // Restrict candidates to base64 so a comma in a payload cannot become
      // a new, external candidate in the browser's srcset parser.
      const candidate = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=]+(?:\s+(?:[1-9]\d*w|\d+(?:\.\d+)?x))?$/i;
      if (!value.trim().split(/,\s+(?=data:)/i).every(source => candidate.test(source))) return [];
    } else if (svg && svgAttrs.has(key)) {
      if (/url\s*\(/i.test(value) && !/^url\(\s*#[\w:.-]+\s*\)$/.test(value)) return [];
      if (value.includes('\\')) return [];
    } else if (!commonAttrs.has(key) && !/^(?:aria|data)-[\w.-]+$/.test(key)) return [];
    return [' ' + name + '="' + escapeMockupMarkup(safe) + '"'];
  }).join('');
}

export function sanitizeMockup(source: string, depth = 0) {
  // Cheerio uses the HTML5 tree builder. The serialized body is the input to
  // both the sandbox and the shadow copy, so browser tree repairs agree.
  const $ = load(source.replace(/\0/g, '\ufffd'), { scriptingEnabled: false });
  const styles: string[] = [];
  const markup: string[] = [];
  function serialize(nodes: AnyNode[], depth: number) {
    if (depth > 256) return;
    for (const node of nodes) {
      if (node.type === 'text') {
        markup.push(escapeMockupMarkup(node.data));
        continue;
      }
      if (node.type !== 'tag' && node.type !== 'style' && node.type !== 'script') continue;
      if (node.name === 'style') {
        const css = sanitizeMockupCss(node.children.map(child => child.type === 'text' ? child.data : '').join(''));
        if (css) styles.push('<style>' + css + '</style>');
        continue;
      }
      if (node.name === 'link' && node.attribs.rel?.toLowerCase() === 'stylesheet') {
        const css = dataStylesheet(node.attribs.href ?? '');
        if (css) styles.push('<style>' + css + '</style>');
        continue;
      }
      if (discard.has(node.name.toLowerCase())) continue;
      const tag = node.name === 'form' ? 'div' : node.name;
      if (!(node.namespace === svgNamespace ? svgTags : htmlTags).has(tag)) {
        serialize(node.children, depth + 1);
        continue;
      }
      markup.push('<' + tag + safeAttributes(node, depth) + '>');
      if (!voidTags.has(tag)) {
        serialize(node.children, depth + 1);
        markup.push('</' + tag + '>');
      }
    }
  }
  const root = $('html')[0];
  const body = $('body')[0];
  serialize($('head')[0].children, 0);
  markup.length = 0;
  serialize(body.children, 0);
  return {
    rootAttributes: safeAttributes(root, depth),
    bodyAttributes: safeAttributes(body, depth),
    styles: styles.join(''),
    body: markup.join(''),
  };
}

export function canonicalMockupText(body: string) {
  const parsed = load('<body>' + body + '</body>', { scriptingEnabled: false });
  return indexMockupText<AnyNode>(parsed('body')[0],
    node => 'children' in node ? node.children : [],
    node => node.type === 'text' ? node.data : null).text;
}

/** Visible page text, matching the viewer index after sanitizing. */
export function mockupHtmlText(source: string) {
  return canonicalMockupText(sanitizeMockup(source).body);
}
