import * as cheerio from 'cheerio';

export interface ExtractedLink {
    url: string;
    anchorText: string;
    nofollow: boolean;
}

export interface HtmlEvidence {
    title?: string;
    metaDescription?: string;
    metaDescriptionLength: number;
    canonicalUrl?: string;
    robotsDirectives: string[];
    h1s: string[];
    h2s: string[];
    h3s: string[];
    imageCount: number;
    imagesMissingAlt: number;
    wordCount: number;
    links: ExtractedLink[];
}

function cleanText(value: string | undefined) {
    const cleaned = value?.replace(/\s+/g, ' ').trim();
    return cleaned || undefined;
}

function absoluteHttpUrl(value: string | undefined, baseUrl: string) {
    if (!value) return undefined;
    try {
        const url = new URL(value, baseUrl);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
        url.hash = '';
        return url.toString();
    } catch {
        return undefined;
    }
}

export function parseXRobotsTag(header: string | readonly string[] | undefined): string[] {
    const directives = new Set<string>();
    // HTTP dates in unavailable_after can include a comma after the weekday.
    for (const value of typeof header === 'string' ? [header] : header ?? []) {
        let agent = '';
        for (const part of value.toLowerCase().split(/,(?!\s*\d{1,2}\s+[a-z]{3}\s+\d{4})/)) {
            const scoped = part.trim().match(/^([a-z0-9_*-]+):\s*(.*)$/);
            let directive = part.trim();
            if (scoped && !['max-snippet', 'max-image-preview', 'max-video-preview', 'unavailable_after'].includes(scoped[1])) {
                agent = scoped[1];
                directive = scoped[2];
            }
            if (directive) directives.add(agent && agent !== '*' ? `${agent}: ${directive}` : directive);
        }
    }
    return [...directives];
}

export function extractHtmlEvidence(html: string, responseUrl: string): HtmlEvidence {
    const $ = cheerio.load(html);
    const baseCandidate = absoluteHttpUrl($('base[href]').first().attr('href'), responseUrl);
    const baseUrl = baseCandidate ?? responseUrl;
    const title = cleanText($('title').first().text());
    const metaDescription = cleanText($('meta[name="description" i]').first().attr('content'));
    const canonicalUrl = absoluteHttpUrl($('link[rel~="canonical" i]').first().attr('href'), baseUrl);
    const robotsDirectives = ($('meta[name="robots" i]').first().attr('content') ?? '')
        .split(',')
        .map(value => value.trim().toLowerCase())
        .filter(Boolean);
    const h1s = $('h1').toArray().map(element => cleanText($(element).text())).filter((value): value is string => Boolean(value));

    $('script,style,noscript,template,svg').remove();
    const headings = (selector: string) => $(selector).toArray()
        .map(element => cleanText($(element).text()))
        .filter((value): value is string => Boolean(value)).slice(0, 50)
        .map(value => Array.from(value).slice(0, 300).join(''));
    const images = $('img').filter((_index, element) => {
        const image = $(element);
        return !(/^data:/i.test(image.attr('src')?.trim() ?? '') && image.attr('width') === '1' && image.attr('height') === '1');
    });
    const bodyText = cleanText($('body').text()) ?? '';
    const wordCount = bodyText ? bodyText.split(/\s+/u).filter(Boolean).length : 0;
    const links: ExtractedLink[] = [];
    $('a[href]').each((_index, element) => {
        const raw = $(element).attr('href')?.trim();
        if (!raw || raw.startsWith('#')) return;
        const url = absoluteHttpUrl(raw, baseUrl);
        if (!url) return;
        const rel = ($(element).attr('rel') ?? '').toLowerCase().split(/\s+/);
        links.push({
            url,
            anchorText: cleanText($(element).text()) ?? '',
            nofollow: rel.includes('nofollow'),
        });
    });

    return {
        title, metaDescription, metaDescriptionLength: Array.from(metaDescription ?? '').length,
        canonicalUrl, robotsDirectives, h1s, h2s: headings('h2'), h3s: headings('h3'),
        imageCount: images.length, imagesMissingAlt: images.filter(':not([alt])').length,
        wordCount, links,
    };
}

export function extractSitemapLocations(xml: string) {
    const $ = cheerio.load(xml, { xmlMode: true });
    return $('loc').toArray().map(element => cleanText($(element).text())).filter((value): value is string => Boolean(value));
}
