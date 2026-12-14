import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { activeExperience } from './experience';

test('every staff page is inventoried and covered by the redesigned shell or the strategy exception', () => {
    const audit = readFileSync('docs/phase8-parity.md', 'utf8');
    const config = { organizationId: 'org', cobalt: true };
    for (const file of readdirSync('app/(dashboard)', { recursive: true })) {
        if (!file.endsWith('/page.tsx')) continue;
        const route = '/' + file.slice(0, -'/page.tsx'.length);
        assert.ok(audit.includes('| ' + route + ' |'), route);
        if (route === '/workspace/[id]/strategy/[planId]') continue;
        assert.equal(activeExperience(config, 'org', route), config, route);
        assert.equal(activeExperience(config, 'different', route), null);
    }
    const source = readFileSync('app/(dashboard)/workspace/[id]/page.tsx', 'utf8');
    const tabs = source.match(/^type Tab = (.*);/m)?.[1].matchAll(/'([^']+)'/g);
    assert.ok(tabs);
    for (const [, tab] of tabs) assert.ok(audit.includes(tab), tab);
});
