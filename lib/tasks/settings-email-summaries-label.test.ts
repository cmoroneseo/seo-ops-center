import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('the Settings Email Summaries checkbox is named by its label', () => {
    const source = readFileSync(new URL('../../app/(dashboard)/settings/page.tsx', import.meta.url), 'utf8');
    const label = source.match(/<label htmlFor="([^"]+)"[^>]*>Email Summaries<\/label>/);
    assert.ok(label, 'Email Summaries label points at a control');
    assert.match(source, new RegExp(`<input id="${label[1]}" type="checkbox"`));
});
