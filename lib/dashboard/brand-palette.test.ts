import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const pink = '(?:ec4899|fdf2f8|fbcfe8)';

// Classic components shown inside the redesign (roadmap and monthly board)
// keep their pink literals. Each one must be remapped to cobalt by internal.css.
test('every Classic pink utility rendered inside the redesign has a cobalt mapping', () => {
    const css = read('app/(dashboard)/internal.css');
    const tokens = new Set<string>();
    for (const dir of ['components/campaign-workspace', 'components/seo-plan']) {
        for (const file of readdirSync(join(process.cwd(), dir)).filter(f => f.endsWith('.tsx'))) {
            const source = read(join(dir, file));
            for (const m of source.matchAll(new RegExp(`[\\w:/-]*\\[#${pink}\\][\\w/.-]*`, 'g'))) tokens.add(`[class~="${m[0]}"]`);
            for (const m of source.matchAll(new RegExp(`(fill|stroke)="#${pink}"`, 'g'))) tokens.add(`[${m[0]}]`);
        }
    }
    assert.ok(tokens.size > 5);
    const missing = [...tokens].filter(t => !css.includes(t));
    assert.deepEqual(missing, []);
});

test('redesign canvases stay neutral: light #F6F8FC, dark #0B0B0C on #171719, no navy or warm paper', () => {
    const approved = read('app/(dashboard)/approved.css');
    assert.match(approved, /--canvas: #f6f8fc;/);
    assert.match(approved, /--canvas: #0b0b0c;/);
    assert.match(approved, /--surface: #171719;/);
    const shell = read('app/(dashboard)/experience.css');
    assert.match(shell, /--background: #f6f8fc;/);
    assert.match(shell, /--background: #0b0b0c;/);
    assert.match(shell, /--card: #171719;/);
    const files = ['approved.css', 'internal.css', 'client-experience.css', 'work-experience.css', 'intelligence.css', 'experience.css']
        .map(f => 'app/(dashboard)/' + f).concat('components/portal/pilot.css', 'components/portal/report-pilot.css');
    const offBrand = /#(?:0f172a|1e293b|111827|1f2937|151c2c|0b1220|172033|fdf8f0|faf7f2|f5f0e8|fdfaf5|fffbf2|f7f3ea)\b/i;
    for (const file of files) assert.doesNotMatch(read(file), offBrand, file);
});
