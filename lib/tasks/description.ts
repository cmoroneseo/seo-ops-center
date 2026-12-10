import { parseDocument } from 'htmlparser2';

type ChildNode = ReturnType<typeof parseDocument>['children'][number];
type Element = Extract<ChildNode, { attribs: Record<string, string> }>;

const MARKUP = /<\/?[a-z][\w:-]*(?:\s[^<>]*|\/?)>|<!--/i;
const ENTITY = /&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]+);/i;
const BLOCKS = new Set(['p', 'div', 'section', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'pre', 'blockquote']);
const HIDDEN = new Set(['script', 'style', 'iframe', 'object', 'template']);
const LINK_PROTOCOL = /^(https?:\/\/|mailto:)/i;

// Also remove attachment tokens that were copied independently of the HTML.
function stripAttachmentTokens(value: string): string {
    return value.replace(/\bsgid\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)?|\bbc-attachment\b/gi, '');
}

function contentType(attributes: Record<string, string>): string {
    return attributes['content-type'] || attributes['data-content-type'] || attributes['data-trix-content-type'] || '';
}

function isMention(attributes: Record<string, string>): boolean {
    return /\bmention\b/i.test([contentType(attributes), attributes.class, attributes['data-type']].join(' '));
}

function childElement(node: Element, name: string): Element | undefined {
    return node.children.find((child): child is Element => 'attribs' in child && child.name === name);
}

function figureCaption(figure: Element): string {
    const caption = childElement(figure, 'figcaption');
    return caption ? render(caption.children, false).trim() : '';
}

function isRepeatedMentionFigure(figure: Element): boolean {
    let previous = figure.prev;
    while (previous?.type === 'text' && !previous.data.trim()) previous = previous.prev;
    if (!previous || !('attribs' in previous)) return false;
    const attachment = previous.name === 'p' ? childElement(previous, 'bc-attachment') : previous;
    if (attachment?.name !== 'bc-attachment' || !isMention(attachment.attribs)) return false;
    const original = childElement(attachment, 'figure');
    const image = childElement(figure, 'img')?.attribs.src;
    return !!original && !!image && image === childElement(original, 'img')?.attribs.src
        && figureCaption(figure) === figureCaption(original);
}

function attachmentText(attributes: Record<string, string>, caption = ''): string {
    const label = caption.trim() || attributes.caption?.trim() || attributes.filename?.trim()
        || attributes.name?.trim() || attributes['data-name']?.trim() || attributes.alt?.trim();
    if (isMention(attributes)) {
        const name = caption.trim() || (attributes.content && render(parseDocument(attributes.content).children, false).trim()) || label;
        if (name) return `@${name.replace(/^@/, '').replace(/\s+/g, ' ')}`;
    }
    const detail = label || contentType(attributes);
    return detail ? `[attachment: ${detail}]` : '[attachment]';
}

function linkText(content: string, href: string): string {
    const label = content.trim();
    if (!label) return href;
    const target = href.replace(LINK_PROTOCOL, '').replace(/\/+$/, '');
    const visible = label.replace(LINK_PROTOCOL, '').replace(/\/+$/, '');
    const prefix = visible.replace(/(?:…|\.{3})$/, '');
    const looksLikeUrl = LINK_PROTOCOL.test(label) || /^(?:[\w-]+\.)+[\w-]+/.test(label);
    const matches = label.includes(href) || visible === target
        || (looksLikeUrl && !!prefix && target.startsWith(prefix));
    return content.replace(label, () => matches ? href : `${label} (${href})`);
}

function isBlock(node: ChildNode | null): boolean {
    return !!node && 'name' in node && (BLOCKS.has(node.name) || node.name === 'li');
}

function render(nodes: ChildNode[], includeLinkTargets = true): string {
    return nodes.map(node => {
        if (node.type === 'text') {
            if (!node.data.trim() && (isBlock(node.prev) || isBlock(node.next))) return '';
            return node.data;
        }
        if (!('attribs' in node) || HIDDEN.has(node.name)) return '';
        if (node.name === 'br') return '\n';
        if (node.name === 'bc-attachment') {
            const figure = childElement(node, 'figure');
            const caption = figure ? figureCaption(figure) : '';
            return attachmentText(node.attribs, caption || render(node.children, false));
        }
        if (node.name === 'figure') {
            // Basecamp can serialize a second copy of a mention's avatar after its paragraph.
            if (isRepeatedMentionFigure(node)) return '';
            const attachment = childElement(node, 'bc-attachment');
            if (attachment || isMention(node.attribs)) {
                const attributes = { ...node.attribs, ...attachment?.attribs };
                const label = figureCaption(node) || render(node.children.filter(child => child !== attachment), false);
                const text = attachmentText(attributes, label);
                return isMention(attributes) ? text : `\n${text}\n`;
            }
        }
        const content = render(node.children, includeLinkTargets);
        if (node.name === 'li') return `- ${content.trim()}\n`;
        const href = node.attribs.href?.trim();
        if (node.name === 'a' && includeLinkTargets && href && LINK_PROTOCOL.test(href)) {
            return linkText(content, href);
        }
        if (BLOCKS.has(node.name)) return `\n${content}\n`;
        return content;
    }).join('');
}

export function normalizeDescriptionText(value?: string | null): string {
    return (value ?? '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ')
        .replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Editable plain text. Preserve plain formatting and normalize imported HTML. */
export function taskDescriptionText(value?: string | null): string {
    let text = value ?? '';
    // Entity decoding and token removal can uncover more markup.
    for (;;) {
        const rendered = MARKUP.test(text) || ENTITY.test(text)
            ? normalizeDescriptionText(render(parseDocument(text, { decodeEntities: true, recognizeSelfClosing: true }).children))
            : text;
        const cleaned = stripAttachmentTokens(rendered);
        if (cleaned === text) return text;
        text = cleaned;
    }
}

export function taskDescriptionChanged(original: string | undefined, edited: string): boolean {
    return normalizeDescriptionText(taskDescriptionText(original)) !== normalizeDescriptionText(edited);
}
