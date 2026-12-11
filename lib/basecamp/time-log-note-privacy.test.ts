import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('Basecamp queries never select or insert the private time-log note', () => {
    const directory = fileURLToPath(new URL('.', import.meta.url));
    for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !/\.[jt]sx?$/.test(entry.name) || entry.name.endsWith('.test.ts')) continue;
        const source = readFileSync(join(entry.parentPath, entry.name), 'utf8');
        const queries = source.matchAll(/\.from\(\s*(['"`])time_logs\1\s*\)([^;]*)/g);
        for (const [, , chain] of queries) {
            for (const [, , columns] of chain.matchAll(/\.select\(\s*(['"`])([^'"`]*)\1/g)) {
                // Top-level * would load note even without naming it.
                assert.doesNotMatch(columns, /(?:^|,)\s*\*(?=\s*,|\s*$)|\bnote\b/, entry.name);
            }
            for (const [, values] of chain.matchAll(/\.insert\(\s*(\[?\s*\{[^}]*\})/g)) {
                assert.doesNotMatch(values, /(?:[{,])\s*['"]?note['"]?\s*[:},]/, entry.name);
            }
        }
    }
});
