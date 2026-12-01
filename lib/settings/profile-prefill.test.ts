import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ProfileInformationCard } from '../../components/settings/ProfileInformationCard.tsx';
import { mergeProfilePrefill, resolveProfilePrefill, type ProfileFieldValues } from './profile-prefill.ts';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const blank: ProfileFieldValues = { fullName: '', email: '' };

test('profile fields stay unset until the session or the profile row is ready', () => {
    assert.equal(resolveProfilePrefill({
        sessionReady: false,
        membersLoaded: false,
        member: null,
        auth: null,
    }), null);
    assert.equal(resolveProfilePrefill({
        sessionReady: false,
        membersLoaded: false,
        member: null,
        auth: { email: 'qa@example.com', fullName: 'Bug Hunter QA 2' },
    }), null);
});

test('profile fields prefill from the same row the team list shows', () => {
    const values = resolveProfilePrefill({
        sessionReady: true,
        membersLoaded: true,
        member: { fullName: 'Bug Hunter QA 2', email: 'qa@example.com' },
        auth: { email: 'other@example.com', fullName: 'Auth Name' },
    });
    assert.deepEqual(values, { fullName: 'Bug Hunter QA 2', email: 'qa@example.com' });
});

test('auth name and email fill the form while the member list is still loading', () => {
    const values = resolveProfilePrefill({
        sessionReady: true,
        membersLoaded: false,
        member: null,
        auth: { email: 'qa@example.com', name: 'Bug Hunter QA 2' },
    });
    assert.deepEqual(values, { fullName: 'Bug Hunter QA 2', email: 'qa@example.com' });
});

test('a blank profile name falls back to auth, and an email prefix is not a name', () => {
    const values = resolveProfilePrefill({
        sessionReady: true,
        membersLoaded: true,
        member: { fullName: '  ', email: '' },
        auth: { email: 'qa@example.com', fullName: '   ', name: '' },
    });
    assert.deepEqual(values, { fullName: '', email: 'qa@example.com' });
});

test('a typed name is kept when the profile arrives later', () => {
    const next = mergeProfilePrefill(
        { fullName: 'Typed Name', email: '' },
        { fullName: 'Bug Hunter QA 2', email: 'qa@example.com' },
        { fullName: true },
    );
    assert.deepEqual(next, { fullName: 'Typed Name', email: 'qa@example.com' });

    const filled = mergeProfilePrefill(
        blank,
        { fullName: 'Bug Hunter QA 2', email: 'qa@example.com' },
        { fullName: false },
    );
    assert.deepEqual(filled, { fullName: 'Bug Hunter QA 2', email: 'qa@example.com' });
});

test('the profile card shows the signed-in name and email, and the name stays editable', () => {
    const html = renderToStaticMarkup(createElement(ProfileInformationCard, {
        fullName: 'Bug Hunter QA 2',
        email: 'qa@example.com',
        onFullNameChange: () => undefined,
    }));
    assert.match(html, /id="profile-full-name"/);
    assert.match(html, /value="Bug Hunter QA 2"/);
    assert.match(html, /id="profile-email"[^>]*disabled/);
    assert.match(html, /value="qa@example.com"/);
    assert.equal(html.includes('id="profile-full-name" disabled'), false);
});

test('the organization provider does not log the signed-in email', () => {
    const source = readFileSync(new URL('../../components/providers/organization-provider.tsx', import.meta.url), 'utf8');
    assert.equal(source.includes('Authenticated user'), false);
    assert.equal(/console\.(log|info|debug|warn)\([^)]*email/.test(source), false);
});
