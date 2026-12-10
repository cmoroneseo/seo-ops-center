import { parseDocument } from 'htmlparser2';

type ChildNode = ReturnType<typeof parseDocument>['children'][number];

const MARKUP = /<\/?[a-z][\w:-]*(?:\s[^<>]*|\/?)>|<!--/i;
const ENTITY = /&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]+);/i;
const BLOCKS = new Set(['p', 'div', 'section', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'pre', 'blockquote']);
const HIDDEN = new Set(['script', 'style', 'iframe', 'object', 'template']);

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

function attachmentText(attributes: Record<string, string>, caption = ''): string {
    const label = caption.trim() || attributes.caption?.trim() || attributes.filename?.trim()
        || attributes.name?.trim() || attributes['data-name']?.trim() || attributes.alt?.trim();
    if (isMention(attributes)) {
        const name = label || (attributes.content && render(parseDocument(attributes.content).children, false).trim());
        if (name) return `@${name.replace(/^@/, '')}`;
    }
    const detail = label || contentType(attributes);
    return detail ? `[attachment: ${detail}]` : '[attachment]';
}

function render(nodes: ChildNode[], includeLinkTargets = true): string {
    return nodes.map(node => {
        if (node.type === 'text') return node.data;
        if (!('attribs' in node) || HIDDEN.has(node.name)) return '';
        if (node.name === 'br') return '\n';
        if (node.name === 'bc-attachment') return attachmentText(node.attribs, render(node.children, false));
        if (node.name === 'figure') {
            const attachment = node.children.find(child => 'name' in child && child.name === 'bc-attachment');
            const caption = node.children.find(child => 'name' in child && child.name === 'figcaption');
            if ((attachment && 'attribs' in attachment) || isMention(node.attribs)) {
                const label = caption && 'children' in caption ? render(caption.children, false) : '';
                const attributes = { ...node.attribs, ...(attachment && 'attribs' in attachment ? attachment.attribs : {}) };
                return `\n${attachmentText(attributes, label || render(node.children.filter(child => child !== attachment), false))}\n`;
            }
        }
        const content = render(node.children, includeLinkTargets);
        if (node.name === 'li') return `- ${content.trim()}\n`;
        if (node.name === 'a' && includeLinkTargets && /^(https?:\/\/|mailto:)/i.test(node.attribs.href ?? '')) {
            return `${content} (${node.attribs.href})`;
        }
        if (BLOCKS.has(node.name)) return `\n${content}\n`;
        return content;
    }).join('');
}

/** Editable plain text. Preserve plain formatting and normalize imported HTML. */
export function taskDescriptionText(value?: string | null): string {
    let text = value ?? '';
    // Entity decoding can reveal escaped markup. Continue until the output
    // can also be passed through this function unchanged.
    while (MARKUP.test(text) || ENTITY.test(text)) {
        const rendered = render(parseDocument(text, { decodeEntities: true, recognizeSelfClosing: true }).children);
        if (rendered === text) break;
        text = rendered.replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    }
    return stripAttachmentTokens(text);
}

export function taskDescriptionChanged(original: string | undefined, edited: string): boolean {
    return taskDescriptionText(original) !== edited;
}
