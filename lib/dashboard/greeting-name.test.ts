import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getGreetingName } from './greeting-name';

test('the dashboard greeting does not use the organization name', () => {
    const page = readFileSync(new URL('../../app/(dashboard)/dashboard/page.tsx', import.meta.url), 'utf8');
    assert.doesNotMatch(page, /Welcome back[^\n]*organization\??\.name/);
});

test('uses the first whitespace-separated token of the full name', () => {
    assert.equal(getGreetingName({ fullName: ' Ada\tLovelace ', displayName: 'Other', email: '' }), 'Ada');
    assert.equal(getGreetingName({ fullName: 'Bug Hunter QA 2', displayName: '', email: '' }), 'Bug');
    assert.equal(getGreetingName({ fullName: 'Sasha', displayName: '', email: '' }), 'Sasha');
});

test('falls back to the display name or email local-part', () => {
    assert.equal(getGreetingName({ fullName: '  ', displayName: 'ada', email: 'ada@example.com' }), 'ada');
    assert.equal(getGreetingName({ fullName: '', displayName: 'Ada Lovelace', email: '' }), 'Ada');
    assert.equal(getGreetingName({ fullName: '', displayName: '', email: 'ada@example.com' }), 'ada');
    assert.equal(getGreetingName({ fullName: '', displayName: 'Team', email: 'Team@example.com' }), 'Team');
    assert.equal(getGreetingName({ fullName: 'Team', displayName: 'Team', email: '' }), 'Team');
});

test('omits the name when identity is unavailable or the display name is a placeholder', () => {
    assert.equal(getGreetingName({ fullName: '', displayName: ' ', email: '' }), null);
    assert.equal(getGreetingName({ fullName: '', displayName: 'Team', email: '' }), null);
});
