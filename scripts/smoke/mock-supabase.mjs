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
export const multiPieceClient = { id: '66666666-6666-4666-8666-666666666666', name: 'Smoke Multi-piece Client', domain: 'multi.example.test' };
export const unmatchedClientId = '77777777-7777-4777-8777-777777777777';
export const outsideTimelineClient = { id: '88888888-8888-4888-8888-888888888888', name: 'Smoke Classic Outside Pilot', domain: 'outside.example.test' };

const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const [year, month, day] = now.split('-').map(Number);
function monthStart(offset) {
    return new Date(Date.UTC(year, month - 1 + offset - (day < 4 ? 1 : 0), 4)).toISOString().slice(0, 10);
}
const hrigTitles = [
    'Fractional HR Vs HRIG', 'PEO vs HR Consulting', 'Managed Payroll Why', 'HRIS Implementation',
    'HR compliance checklist', 'Payroll compliance checklist', 'How To Leave a PEO- Transition Guide',
];
const hrigDates = ['10/18/2026', '10/19/2026', '10/20/2026', '10/21/2026', '12/10/2026', '12/10/2026', null];
function piece(client, title, start, stage, index, importedDate = null) {
    return {
        id: `${client.id}-piece-${index}`, client_id: client.id, organization_id: organization.id,
        title, contract_month_start: start, content_type: 'blog', stage,
        origin: 'import', imported_date_raw: importedDate, source_label: 'Imported from the old sheet, Dec 10',
    };
}
const pieces = [
    ...hrigTitles.map((title, index) => piece(clientA, title, monthStart(index - 6), index < 4 ? 'published' : 'delivered', index, hrigDates[index])),
    piece(multiPieceClient, 'AC repair cost guide', monthStart(-2), 'published', 1),
    piece(multiPieceClient, 'Furnace installation', monthStart(-2), 'published', 2),
    piece(multiPieceClient, 'How long does an AC last?', monthStart(-2), 'published', 3),
    piece(multiPieceClient, 'Heat pump vs furnace', monthStart(-1), 'published', 4),
    piece(multiPieceClient, 'Duct cleaning', monthStart(-1), 'delivered', 5),
    piece(multiPieceClient, 'Do I need a tune-up?', monthStart(-1), 'draft', 6),
    piece(multiPieceClient, 'Thermostat installation', monthStart(0), 'brief', 7),
];
function term(client, start, count) {
    return { effective_from: start, pieces_per_month: count, superseded_at: null,
        client_id: client.id, organization_id: organization.id };
}


const userRow = { id: user.id, email: user.email, full_name: 'Smoke Tester', system_role: 'user', created_at: createdAt };

const tables = new Map(Object.entries({
    organizations: [organization],
    organization_members: [{
        id: '55555555-5555-4555-8555-555555555555', organization_id: organization.id,
        user_id: user.id, role: 'owner', created_at: createdAt, organization, user: userRow,
    }],
    users: [userRow],
    clients: [clientA, clientB, multiPieceClient, outsideTimelineClient].map(client => ({
        ...client, organization_id: organization.id, status: 'active', created_at: createdAt,
        custom_fields: {}, seo_hours: 10, launch_date_override: null,
        launch_date: monthStart(client.id === clientA.id ? -6 : -2),
    })),
    client_content_terms: [term(clientA, monthStart(0), 1), term(clientB, monthStart(-2), 0), term(multiPieceClient, monthStart(-2), 3), term(outsideTimelineClient, monthStart(-2), 2)],
    client_deliverable_settings: [{
        organization_id: organization.id, client_id: clientA.id, publisher: 'team',
        publisher_assignee_id: user.id, pace_from: null,
    }],
    deliverable_pieces: pieces,
    deliverable_stage_events: pieces.map(piece => ({
        organization_id: organization.id, client_id: piece.client_id, piece_id: piece.id,
        kind: 'import_seed', source: 'import', dates_verified: false,
        occurred_on: piece.imported_date_raw ? new Date(piece.imported_date_raw + ' UTC').toISOString().slice(0, 10) : null,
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

export function startMock({ port, appOrigin, taskWorkspace = false }) {
    // Per-run, loopback-only state for the task workspace browser test.
    const clients = [...tables.get('clients')];
    const tasks = [];
    const deliveries = [];
    const initiative = { id: crypto.randomUUID(), title: 'Improve search coverage', priority: 2,
        client_id: clientA.id, organization_id: organization.id, state: 'in_progress' };
    return createServer(async (req, res) => {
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
        if (taskWorkspace && url.pathname === '/rest/v1/rpc/create_client_with_setup' && req.method === 'POST') {
            let raw = '';
            for await (const chunk of req) raw += chunk;
            const input = JSON.parse(raw);
            if (input.p_organization_id !== organization.id || !input.p_name || !input.p_request_id ||
                !input.p_scope || !Array.isArray(input.p_items) || input.p_items.length !== 0) return send(400, {});
            const id = crypto.randomUUID();
            clients.push({ id, organization_id: organization.id, name: input.p_name, status: 'onboarding' });
            return send(200, id);
        }
        if (url.pathname.startsWith('/rest/v1/rpc/')) return send(200, []);
        if (!url.pathname.startsWith('/rest/v1/')) return send(404, {});

        const table = url.pathname.slice('/rest/v1/'.length);
        const filters = Array.from(url.searchParams).filter(([, value]) => value.startsWith('eq.'));
        const workspaceTasks = taskWorkspace && table === 'tasks';
        const workspaceDeliveries = taskWorkspace && table === 'deliverables';
        const source = table === 'clients' ? clients : workspaceTasks ? tasks : workspaceDeliveries ? deliveries
            : taskWorkspace && table === 'campaign_initiatives' ? [initiative] : tables.get(table) ?? [];
        const rows = source.filter(row =>
            filters.every(([column, value]) => String(row[column]) === value.slice(3)),
        );
        if ((workspaceTasks || workspaceDeliveries) && ['POST', 'PATCH'].includes(req.method)) {
            let raw = '';
            for await (const chunk of req) raw += chunk;
            const parsed = JSON.parse(raw);
            const body = Array.isArray(parsed) ? parsed[0] : parsed;
            if (req.method === 'POST') {
                if (body.organization_id !== organization.id || body.client_id !== clientA.id ||
                    (workspaceTasks && body.created_by !== user.id)) return send(403, {});
                if (workspaceTasks && body.id && tasks.some(t => t.id === body.id))
                    return send(409, { code: '23505', message: 'Duplicate task' });
                const saved = { ...body, id: body.id ?? crypto.randomUUID(), parent_task_id: null, clients: { name: clientA.name } };
                (workspaceTasks ? tasks : deliveries).push(saved);
                return send(201, saved);
            }
            if (rows.length !== 1 || url.searchParams.get('id') !== 'eq.' + rows[0].id) return send(404, {});
            Object.assign(rows[0], body);
            return send(200, rows[0]);
        }
        if (req.method === 'HEAD') {
            let count = rows.length;
            const keys = [...url.searchParams.keys()];
            const pilotScope = url.searchParams.get('organization_id')?.startsWith('eq.')
                && url.searchParams.get('client_id')?.startsWith('eq.');
            // Classic also issues HEAD requests (for example, assignee-filtered task counts).
            // Only feed the owner pilot work fixtures to its exact read shapes.
            const pilotTaskCount = table === 'tasks' && url.searchParams.get('parent_task_id') === 'is.null'
                && keys.every(key => ['select', 'organization_id', 'client_id', 'parent_task_id', 'basecamp_todo_id'].includes(key));
            const pilotDeliverableCount = table === 'deliverables'
                && keys.every(key => ['select', 'organization_id', 'client_id'].includes(key));
            if (pilotScope && (pilotTaskCount || pilotDeliverableCount)) {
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
