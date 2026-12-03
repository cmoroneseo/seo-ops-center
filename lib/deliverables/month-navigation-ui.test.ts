import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const surfaces = [
    ['agency Deliverables', '../../app/(dashboard)/deliverables/page.tsx'],
    ['client Deliverables', '../../components/deliverables/ClientDeliverablesTab.tsx'],
] as const;

for (const [name, path] of surfaces) {
    test(`${name} names both month navigation buttons`, () => {
        const source = readFileSync(new URL(path, import.meta.url), 'utf8');
        assert.match(source, /<button\s+type="button"\s+aria-label="Previous month"\s+onClick=\{\(\) => setMonthOffset\(\(o\) => o - 1\)\}/);
        assert.match(source, /<button\s+type="button"\s+aria-label="Next month"\s+onClick=\{\(\) => setMonthOffset\(\(o\) => o \+ 1\)\}/);
    });
}
