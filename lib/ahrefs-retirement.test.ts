import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const retiredRoutes = [
    'integrations/ahrefs',
    'reports/[id]/rank-tracker',
    'reports/position-tracking/ahrefs',
    'campaign/keyword-research',
];

test('the retired Ahrefs endpoints have no App Router handlers', () => {
    for (const route of retiredRoutes) {
        assert.equal(existsSync(join('app/api', route, 'route.ts')), false, route);
    }
});

test('application code cannot reference the Ahrefs API or call retired routes', () => {
    const host = ['api', 'ahrefs', 'com'].join('.');
    const callers = retiredRoutes.map(route => route.split('[id]').at(-1)!);
    for (const root of ['app', 'lib', 'components']) {
        for (const path of readdirSync(root, { recursive: true })) {
            if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
            const file = join(root, path);
            const source = readFileSync(file, 'utf8').toLowerCase();
            assert.equal(source.includes(host), false, file);
            if (!path.endsWith('.test.ts')) {
                for (const route of callers) assert.equal(source.includes(route), false, file);
            }
        }
    }
});
