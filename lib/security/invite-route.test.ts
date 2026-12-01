import { test } from 'node:test';
import assert from 'node:assert/strict';

const request = (body: Record<string, unknown>) => new Request('https://seo-ops.test/api/invite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
});

test('invite rejects unauthenticated and non-admin callers before ledger, auth-admin, or email access', async () => {
    const { createInvitePost } = await import('./invite-route.ts');
    for (const denial of [
        { ok: false as const, status: 401, error: 'Unauthorized' },
        { ok: false as const, status: 403, error: 'Forbidden' },
    ]) {
        const post = createInvitePost({
            authorizeInviter: async () => denial,
            randomToken: () => { throw new Error('token must not be created'); },
            hashToken: () => { throw new Error('hash must not run'); },
            createInvite: async () => { throw new Error('ledger must not run'); },
            revokeInvite: async () => {},
            generateAuthLink: async () => { throw new Error('auth admin must not run'); },
            sendInviteEmail: async () => { throw new Error('email must not send'); },
            siteUrl: 'https://seo-ops.test',
            now: () => new Date('2026-08-20T00:00:00.000Z'),
        });

        const response = await post(request({ email: 'new@example.com', organizationId: 'org-victim' }));
        assert.equal(response.status, denial.status);
    }
});

test('invite binds a one-time ledger record and link to canonical inviter organization and email', async (t) => {
    const { createInvitePost } = await import('./invite-route.ts');
    let record: Record<string, unknown> | null = null;
    let mailed: Record<string, unknown> | null = null;
    const post = createInvitePost({
        authorizeInviter: async organizationId => {
            assert.equal(organizationId, 'org-a');
            return {
                ok: true,
                userId: 'admin-1',
                actorName: 'Canonical Admin',
                organizationId: 'org-a',
                organizationName: 'Canonical Org',
                role: 'admin',
            } as const;
        },
        randomToken: () => 'opaque-token',
        hashToken: value => `hash:${value}`,
        createInvite: async input => { record = input; },
        revokeInvite: async () => {},
        generateAuthLink: async (email, redirectTo) => {
            assert.equal(email, 'new@example.com');
            assert.equal(redirectTo, 'https://seo-ops.test/auth/callback?invite=opaque-token');
            return 'https://auth.test/action';
        },
        sendInviteEmail: async input => { mailed = input; },
        siteUrl: 'https://seo-ops.test',
        now: () => new Date('2026-08-20T00:00:00.000Z'),
    });

    const invite = {
        email: ' NEW@Example.com ',
        organizationId: 'org-a',
        organizationName: 'Spoofed Org',
        invitedByName: 'Spoofed Inviter',
    };

    for (const role of [undefined, 'member', 'viewer']) {
        await t.test(`stores ${role ?? 'member when role is omitted'}`, async () => {
            record = null;
            mailed = null;
            const response = await post(request({ ...invite, role }));

            assert.equal(response.status, 200);
            assert.deepEqual(record, {
                tokenHash: 'hash:opaque-token',
                organizationId: 'org-a',
                email: 'new@example.com',
                role: role ?? 'member',
                invitedBy: 'admin-1',
                expiresAt: '2026-08-27T00:00:00.000Z',
            });
            assert.deepEqual(mailed, {
                to: 'new@example.com',
                inviteUrl: 'https://auth.test/action',
                organizationId: 'org-a',
                organizationName: 'Canonical Org',
                invitedByName: 'Canonical Admin',
            });
        });
    }

    for (const role of ['owner', 'admin', 'invalid', '', null]) {
        await t.test(`rejects role ${JSON.stringify(role)}`, async () => {
            record = null;
            mailed = null;
            const response = await post(request({ ...invite, role }));

            assert.equal(response.status, 400);
            assert.deepEqual(await response.json(), { error: 'Role must be member or viewer' });
            assert.equal(record, null);
            assert.equal(mailed, null);
        });
    }
});

test('invite revokes its ledger record when link generation or email delivery fails', async (t) => {
    const { createInvitePost } = await import('./invite-route.ts');

    for (const step of ['generateAuthLink', 'sendInviteEmail'] as const) {
        for (const failure of ['times out', 'throws']) {
            await t.test(`${step} ${failure}`, { timeout: 500 }, async () => {
                const created: string[] = [];
                const revoked: string[] = [];
                const fail = async () => {
                    if (failure === 'throws') throw new Error('Provider error');
                    return new Promise<never>(() => {});
                };
                const post = createInvitePost({
                    authorizeInviter: async () => ({
                        ok: true,
                        userId: 'admin-1',
                        actorName: 'Canonical Admin',
                        organizationId: 'org-a',
                        organizationName: 'Canonical Org',
                        role: 'admin',
                    }),
                    randomToken: () => 'opaque-token',
                    hashToken: value => `hash:${value}`,
                    createInvite: async input => { created.push(input.tokenHash); },
                    revokeInvite: async tokenHash => { revoked.push(tokenHash); },
                    generateAuthLink: step === 'generateAuthLink' ? fail : async () => 'https://auth.test/action',
                    sendInviteEmail: step === 'sendInviteEmail' ? fail : async () => {},
                    siteUrl: 'https://seo-ops.test',
                    now: () => new Date('2026-08-20T00:00:00.000Z'),
                    timeoutMs: 20,
                });

                const response = await post(request({ email: 'new@example.com', organizationId: 'org-a' }));

                assert.equal(response.status, 502);
                assert.deepEqual(await response.json(), {
                    error: "We couldn't send the invite email right now. Try again, or ask an admin.",
                });
                assert.deepEqual(created, ['hash:opaque-token']);
                assert.deepEqual(revoked, created);
            });
        }
    }
});
