import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';

import { middleware as runMiddleware } from '../../middleware.ts';
import { handleBotRequest, type BotDeps } from './handle.ts';
import { SEO_BOT_NAMES } from './keys.ts';
import {
    BOT_CLIENTS_PATH,
    BOT_TIME_LOGS_PATH,
    BOT_TIMER_PAUSE_PATH,
    BOT_TIMER_RESUME_PATH,
    BOT_TIMER_START_PATH,
    BOT_TIMER_STOP_PATH,
    botRequestDecision,
} from './scope.ts';

const token = 'Bearer seo_bot_example';

test('a bot key may POST task create, task completion, approvals, and timer controls', () => {
    assert.equal(botRequestDecision({
        pathname: '/api/bots/tasks',
        method: 'POST',
        authorization: token,
    }), 'allow');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/tasks/complete',
        method: 'POST',
        authorization: token,
    }), 'allow');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/approvals',
        method: 'POST',
        authorization: token,
    }), 'allow');
    assert.equal(botRequestDecision({
        pathname: '/api/gbp-approvals/requests/00000000-0000-4000-8000-000000000001/link',
        method: 'POST',
        authorization: token,
    }), 'forbid');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/timer/start',
        method: 'POST',
        authorization: token,
    }), 'allow');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/timer/stop',
        method: 'POST',
        authorization: token,
    }), 'allow');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/timer/pause',
        method: 'POST',
        authorization: token,
    }), 'allow');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/timer/resume',
        method: 'POST',
        authorization: token,
    }), 'allow');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/time',
        method: 'POST',
        authorization: token,
    }), 'forbid');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/timer/start',
        method: 'GET',
        authorization: token,
    }), 'forbid');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/keys',
        method: 'POST',
        authorization: token,
    }), 'forbid');
    assert.equal(botRequestDecision({
        pathname: '/api/integrations/basecamp/push',
        method: 'POST',
        authorization: token,
    }), 'forbid');
    assert.equal(botRequestDecision({
        pathname: '/api/bots/tasks',
        method: 'POST',
        authorization: null,
    }), 'ignore');
    assert.equal(botRequestDecision({
        pathname: '/api/cron/cap-bot-timers',
        method: 'GET',
        authorization: 'Bearer some-other-secret',
    }), 'ignore');
});

test('the client lookup is the only route a bot key can GET', () => {
    const pathname = '/api/bots/clients';
    assert.equal(botRequestDecision({ pathname, method: 'GET', authorization: token }), 'allow');
    for (const otherPath of ['/api/bots/tasks', '/api/bots/tasks/complete', '/api/bots/approvals', '/api/bots/keys', `${pathname}/extra`, '/api/clients']) {
        assert.equal(botRequestDecision({ pathname: otherPath, method: 'GET', authorization: token }), 'forbid');
    }
    for (const method of ['POST', 'HEAD', 'DELETE']) {
        assert.equal(botRequestDecision({ pathname, method, authorization: token }), 'forbid');
    }
});

test('middleware forwards standalone completion to the bot handler', async () => {
    const response = await runMiddleware(new NextRequest('https://seo-ops.example.test/api/bots/tasks/complete', {
        method: 'POST', headers: { Authorization: token },
    }));
    assert.equal(response.headers.get('x-middleware-next'), '1');
    assert.equal(response.headers.get('x-middleware-override-headers'), null);
});

test('middleware forwards finished-work requests to the bot handler', async () => {
    const response = await runMiddleware(new NextRequest(`https://seo-ops.example.test${BOT_TIME_LOGS_PATH}`, {
        method: 'POST', headers: { Authorization: token },
    }));
    assert.equal(response.headers.get('x-middleware-next'), '1');
});

test('only seo-manager can read the body on time routes and every key can still look up clients', async () => {
    const timePaths = [BOT_TIMER_START_PATH, BOT_TIMER_PAUSE_PATH, BOT_TIMER_RESUME_PATH, BOT_TIMER_STOP_PATH, BOT_TIME_LOGS_PATH];
    for (const name of [...SEO_BOT_NAMES, 'call-tracking', 'random-bot', 'SEO-Manager']) {
        const manager = name.toLowerCase() === 'seo-manager';
        const calls: string[] = [];
        const deps: Partial<BotDeps> = new Proxy({
            async authenticate() {
                calls.push('authenticate');
                return { id: 'key', organizationId: 'org', revokedAt: null, name };
            },
            async recordKeyUse() {
                calls.push('recordKeyUse');
            },
        }, {
            get(target, key, receiver) {
                assert.ok(Reflect.has(target, key), `unexpected dependency ${String(key)}`);
                return Reflect.get(target, key, receiver);
            },
        });
        assert.equal(botRequestDecision({ pathname: BOT_CLIENTS_PATH, method: 'GET', authorization: token }), 'allow', name);
        for (const pathname of timePaths) {
            calls.length = 0;
            const request = new Request(`https://seo-ops.example.test${pathname}`, {
                method: 'POST', headers: { Authorization: token }, body: 'invalid JSON',
            });
            const response = await handleBotRequest(request, deps as BotDeps);
            assert.equal(request.bodyUsed, manager, `${name} ${pathname}`);
            assert.equal(response.status, manager ? 400 : 403, `${name} ${pathname}`);
            if (!manager) {
                assert.deepEqual(await response.json(), { code: 'forbidden', error: 'Only the seo-manager bot keeps time.' });
                assert.deepEqual(calls, ['authenticate']);
            } else {
                assert.equal((await response.json()).code, 'invalid_json');
            }
        }
    }
});

test('middleware forwards client lookup requests to the route for key validation', async () => {
    const url = 'https://seo-ops.example.test/api/bots/clients?name=Alpha';
    for (const authorization of [null, token, 'Bearer wrong-prefix']) {
        const headers = new Headers();
        if (authorization) headers.set('Authorization', authorization);
        const response = await runMiddleware(new NextRequest(url, { headers }));
        assert.equal(response.headers.get('x-middleware-next'), '1');
    }
    const response = await runMiddleware(new NextRequest(url, { method: 'POST', headers: { Authorization: token } }));
    assert.equal(response.status, 403);
});

test('middleware rejects every other route before the session redirect', () => {
    const middleware = readFileSync(new URL('../../middleware.ts', import.meta.url), 'utf8');
    const decision = middleware.indexOf('botRequestDecision');
    const session = middleware.indexOf('supabase.auth.getUser');
    assert.equal(decision > 0, true);
    assert.equal(session > decision, true);
    assert.match(middleware, /status: 403/);
});

test('all staff approval operations reject bot keys', () => {
    for (const operation of ['link/issue', 'link/extend', 'link/revoke', 'versions', 'final']) {
        assert.equal(botRequestDecision({ pathname: `/api/gbp-approvals/requests/request-id/${operation}`, method: 'POST', authorization: token }), 'forbid');
    }
});

test('a bot key cannot review a capped entry or approve time through any app route', async () => {
    const log = '00000000-0000-4000-8000-000000000001';
    const routes: Array<[string, string]> = [
        [`/api/timesheets/ledger/${log}/trim`, 'PATCH'],
        [`/api/timesheets/ledger/${log}/review`, 'POST'],
        ['/api/time-tracking', 'POST'],
        ['/api/time-tracking', 'PATCH'],
        ['/api/timesheets/approvals', 'POST'],
        ['/api/timesheets/client-review', 'POST'],
        ['/api/timesheets/reconcile', 'POST'],
        ['/api/bots/timer/accept', 'POST'],
        ['/api/bots/timer/review', 'POST'],
        [`/api/bots/time-logs/${log}`, 'PATCH'],
    ];
    for (const [pathname, method] of routes) {
        assert.equal(botRequestDecision({ pathname, method, authorization: token }), 'forbid', `${method} ${pathname}`);
        const response = await runMiddleware(new NextRequest(`https://seo-ops.example.test${pathname}`, {
            method, headers: { Authorization: token },
        }));
        assert.equal(response.status, 403, `${method} ${pathname}`);
    }
    const scope = readFileSync(new URL('./scope.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(scope, /accept|needs_review|\/review['"`]|\/api\/timesheets\/ledger/i);
});
