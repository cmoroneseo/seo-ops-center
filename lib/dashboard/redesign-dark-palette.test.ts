import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The campaign workspace (Overview, Roadmap, Work, Results, initiative and task
// drawers) is Classic code shown inside the owner redesign. It paints with
// literal light hex classes. In the redesign's dark mode every literal that
// would draw a light surface, a light border, or low-contrast text on the dark
// card must be remapped by internal.css. A new literal without a mapping fails here.

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

const SOURCES = [
    ...['components/campaign-workspace', 'components/seo-plan'].flatMap(dir =>
        readdirSync(join(process.cwd(), dir)).filter(f => f.endsWith('.tsx')).map(f => join(dir, f))),
    'components/timer/OpenTimerStrip.tsx',
];

const DARK_CARD = '#171719';

function channel(value: number): number {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
    let h = hex.replace('#', '').toLowerCase();
    if (h.length === 3) h = [...h].map(c => c + c).join('');
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

/** A literal that would be unreadable or glare on the dark card. */
function needsDarkMapping(utility: string, hex: string): boolean {
    if (/^(bg|ring|border)$/.test(utility)) return luminance(hex) > 0.4;
    return contrast(hex, DARK_CARD) < 4.5;
}

function literals(): Map<string, string> {
    const found = new Map<string, string>();
    for (const file of SOURCES) {
        const source = read(file);
        for (const m of source.matchAll(/[\w:/-]*\[#([0-9a-fA-F]{3,8})\][\w/.-]*/g)) {
            const token = m[0];
            if (token.includes('/') && /\]\/\d+$/.test(token)) continue; // translucent tints are covered by the pink test
            const utility = token.split(':').pop()!.replace(/-\[.*$/, '');
            if (!/^(bg|text|border|ring|outline|placeholder)$/.test(utility) && !token.includes(':text-')) continue;
            if (needsDarkMapping(utility, m[1])) found.set(`[class~="${token}"]`, file);
        }
        for (const m of source.matchAll(/(fill|stroke)="(#[0-9a-fA-F]{6})"/g)) {
            if (needsDarkMapping(m[1] === 'fill' ? 'bg' : 'text', m[2])) found.set(`[${m[0]}]`, file);
        }
        if (/\bbg-white\b/.test(source)) found.set('.bg-white', file);
    }
    return found;
}

test('contrast helper matches WCAG reference values', () => {
    assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
    assert.ok(contrast('#71717a', '#171719') < 4.5);
    assert.ok(contrast('#afb0b5', '#171719') >= 4.5);
});

test('every light literal in the redesign campaign workspace has a dark mapping in internal.css', () => {
    const css = read('app/(dashboard)/internal.css');
    const rules = css.split('\n');
    const found = literals();
    assert.ok(found.size > 15, 'scanner found the campaign literals');
    const missing: string[] = [];
    for (const [selector, file] of found) {
        const lines = rules.filter(line => line.includes(selector));
        // A mapping either uses theme tokens (light and dark) or lives in a dark-only rule.
        const mapped = lines.some(line => /\{[^}]*(var\(--|color-mix)/.test(line) || /^\s*\.dark \.ops-preview/.test(line));
        if (!mapped) missing.push(`${selector} (${file})`);
    }
    assert.deepEqual(missing, []);
});

test('dark mappings stay inside the redesign scope', () => {
    const css = read('app/(dashboard)/internal.css');
    for (const line of css.split('\n').filter(l => l.includes('[class~="') && l.includes('{'))) {
        assert.match(line, /^\s*(\.dark )?\.ops-preview /, line);
    }
});

test('the dark campaign text colours clear WCAG AA on the dark card', () => {
    const css = read('app/(dashboard)/internal.css');
    const block = css.slice(css.indexOf('/* Dark campaign workspace'));
    assert.ok(block.length > 0);
    for (const m of block.matchAll(/(?:^|[;{\s])color:\s*(#[0-9a-f]{6})/gim)) {
        assert.ok(contrast(m[1], DARK_CARD) >= 4.5, `${m[1]} on ${DARK_CARD}`);
    }
});
