// Loopback-only Supabase fixtures for the production render smoke test.
import { createServer } from 'node:http';

const createdAt = '2026-01-01T00:00:00.000Z';
export const organization = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Smoke Org', slug: 'smoke', created_at: createdAt, is_internal: false, settings: {},
};
export const user = {
    id: '22222222-2222-4222-8222-222222222222',
    aud: 'authenticated', role: 'authenticated', email: 'smoke@example.com',
    user_metadata: { full_name: 'Smoke Tester' }, app_metadata: {}, created_at: createdAt,
};
export const clientA = { id: '33333333-3333-4333-8333-333333333333', name: 'Smoke Client A', domain: 'a.example.test' };
export const clientB = { id: '44444444-4444-4444-8444-444444444444', name: 'Smoke Client B', domain: 'b.example.test' };

const userRow = { id: user.id, email: user.email, full_name: 'Smoke Tester', system_role: 'user', created_at: createdAt };

const tables = new Map(Object.entries({
    organizations: [organization],
    organization_members: [{
        id: '55555555-5555-4555-8555-555555555555', organization_id: organization.id,
        user_id: user.id, role: 'owner', created_at: createdAt, organization, user: userRow,
    }],
    users: [userRow],
    clients: [clientA, clientB].map(client => ({
        ...client, organization_id: organization.id, status: 'active', created_at: createdAt,
        custom_fields: {}, seo_hours: 10,
    })),
}));

// The pilot reads only HEAD counts. Keep these fixtures separate from Classic list responses.
const pilotWork = {
    tasks: [
        [clientA, null, '100'], [clientA, null, null],
        [clientA, 'parent', '101'], [clientA, 'parent', null],
        [clientB, null, null],
    ].map(([client, parent_task_id, basecamp_todo_id]) => ({
        organization_id: organization.id, client_id: client.id, parent_task_id, basecamp_todo_id,
    })),
    deliverables: [
        [clientA, '2020-01-01'], [clientA, new Date().toISOString().slice(0, 10)],
        [clientB, '2020-02-01'],
    ].map(([client, due_date]) => ({ organization_id: organization.id, client_id: client.id, due_date })),
};

export function startMock({ port, appOrigin }) {
    return createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        res.setHeader('access-control-allow-origin', appOrigin);
        res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] ?? '*');
        res.setHeader('access-control-allow-methods', 'GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS');
        res.setHeader('access-control-expose-headers', 'content-range');
        if (req.method === 'OPTIONS') return res.writeHead(204).end();

        function send(status, body) {
            res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
        }

        if (url.pathname === '/auth/v1/user') return send(200, user);
        if (url.pathname.startsWith('/rest/v1/rpc/')) return send(200, []);
        if (!url.pathname.startsWith('/rest/v1/')) return send(404, {});

        const table = url.pathname.slice('/rest/v1/'.length);
        const filters = Array.from(url.searchParams).filter(([, value]) => value.startsWith('eq.'));
        const rows = (tables.get(table) ?? []).filter(row =>
            filters.every(([column, value]) => String(row[column]) === value.slice(3)),
        );
        if (req.method === 'HEAD') {
            let count = rows.length;
            if (Object.hasOwn(pilotWork, table)) {
                count = pilotWork[table].filter(row => Array.from(url.searchParams).every(([key, value]) => {
                    if (key === 'select') return true;
                    if (value.startsWith('eq.')) return row[key] === value.slice(3);
                    if (value === 'is.null') return row[key] === null;
                    if (value === 'not.is.null') return row[key] != null;
                    throw new Error('Unexpected pilot work filter: ' + key);
                })).length;
            }
            const range = count ? `0-${count - 1}` : '*';
            return res.writeHead(200, { 'content-range': `${range}/${count}` }).end();
        }
        if (req.headers.accept?.includes('application/vnd.pgrst.object+json')) {
            if (rows.length === 1) return send(200, rows[0]);
            return send(406, {
                code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object',
                details: `The result contains ${rows.length} rows`, hint: null,
            });
        }
        return send(200, rows);
    }).listen(port, '127.0.0.1');
}
