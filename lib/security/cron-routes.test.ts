import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { NextRequest } from 'next/server';
import ts from 'typescript';

const cronDirectory = fileURLToPath(new URL('../../app/api/cron/', import.meta.url));
const httpMethods = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;
const reportFactories = /^(reportDraftHandler|reportSendHandler|weeklyDigestHandler)\(cronAuthorized\)$/;

test('every exported cron method starts with the shared secret guard', () => {
    const routes = readdirSync(cronDirectory, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name === 'route.ts');
    assert.ok(routes.length > 0, 'No cron routes found');

    for (const route of routes) {
        const path = join(route.parentPath, route.name);
        const source = readFileSync(path, 'utf8');
        assert.match(source, /import\s*{\s*cronAuthorized\s*}\s*from\s*['"]@\/lib\/security\/cron-auth['"]/, path);
        assert.doesNotMatch(source, /['"](?:@supabase\/ssr|next\/headers)['"]|\b(?:cookies|getUser|getSession|getClaims|require\w*(?:Member|Session|User))\s*\(/, path);

        const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
        const bindings = new Map<string, ts.FunctionDeclaration | ts.Expression>();
        const methods: string[] = [];

        for (const statement of file.statements) {
            assert.ok(!ts.isExportDeclaration(statement), `Check re-exports for cron guards in ${path}`);
            if (!ts.isFunctionDeclaration(statement) && !ts.isVariableStatement(statement)) continue;
            const exported = statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
            const declarations = ts.isFunctionDeclaration(statement) ? [statement] : statement.declarationList.declarations;
            for (const declaration of declarations) {
                if (!declaration.name || !ts.isIdentifier(declaration.name)) continue;
                const name = declaration.name.text;
                const handler = ts.isFunctionDeclaration(declaration) ? declaration : declaration.initializer;
                if (handler) bindings.set(name, handler);
                if (exported && httpMethods.test(name)) methods.push(name);
            }
        }

        assert.ok(methods.length > 0, `No HTTP methods found in ${path}`);
        for (const method of methods) {
            const label = `${method} ${path}`;
            let handler = bindings.get(method);
            const aliases = new Set<string>();
            while (handler && ts.isIdentifier(handler) && !aliases.has(handler.text)) {
                aliases.add(handler.text);
                handler = bindings.get(handler.text);
            }
            assert.ok(handler, `No handler found for ${label}`);
            // The report factories invoke their injected authorization check first.
            if (reportFactories.test(handler.getText(file))) continue;

            assert.ok(ts.isFunctionDeclaration(handler) || ts.isFunctionExpression(handler) || ts.isArrowFunction(handler), label);
            const guard = handler.body && ts.isBlock(handler.body) ? handler.body.statements[0] : undefined;
            assert.ok(guard && ts.isIfStatement(guard), `Missing initial guard for ${label}`);
            assert.equal(guard.expression.getText(file), `!cronAuthorized(${handler.parameters[0]?.name.getText(file)})`, label);
            assert.match(guard.thenStatement.getText(file), /return (?:Next)?Response\.json\(.*status:\s*401/s, label);
        }
    }
});

test('recurring tasks rejects a signed-in request without the cron secret', async t => {
    const originalEnv = process.env;
    t.after(() => { process.env = originalEnv; });
    process.env = Object.assign(Object.create(originalEnv), {
        CRON_SECRET: 'scheduler-fixture',
        NEXT_PUBLIC_SUPABASE_URL: 'https://cron-fixture.supabase.test',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture-anon',
        SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-role',
    });

    const user = { id: 'signed-in-user' };
    const cookie = {
        name: 'sb-cron-fixture-auth-token',
        value: JSON.stringify({
            access_token: 'fixture-access-token',
            refresh_token: 'fixture-refresh-token',
            expires_at: Math.floor(Date.now() / 1_000) + 3_600,
            user,
        }),
    };
    const url = 'https://app.test/api/cron/recurring-tasks';
    const signedIn = new NextRequest(url);
    signedIn.cookies.set(cookie);
    t.mock.method(require('next/headers'), 'cookies', async () => signedIn.cookies);
    const fetch = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        assert.equal(url.origin, 'https://cron-fixture.supabase.test');
        if (url.pathname === '/auth/v1/user') {
            assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-access-token');
            return Response.json(user);
        }
        assert.equal(url.pathname, '/rest/v1/organizations');
        return Response.json([]);
    });

    const { GET, POST } = await import('../../app/api/cron/recurring-tasks/route');
    for (const [method, handler] of [['GET', GET], ['POST', POST]] as const) {
        const response = await handler(new NextRequest(url, { method, headers: signedIn.headers }));
        assert.equal(response.status, 401);
        assert.deepEqual(await response.json(), { error: 'Unauthorized' });
    }
    assert.equal(fetch.mock.callCount(), 0);

    const scheduled = new NextRequest(url, { headers: { authorization: 'Bearer scheduler-fixture' } });
    const response = await GET(scheduled);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).success, true);
    assert.equal(fetch.mock.callCount(), 1);
});
