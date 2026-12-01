type DemoTable = 'clients' | 'projects' | 'campaign_initiatives' | 'tasks' | 'monthly_plans';
type DemoRow = { id: string; organization_id: string; [key: string]: unknown };

interface DemoSeedClient {
    from(table: DemoTable): {
        upsert(rows: DemoRow[], options: { onConflict: string; ignoreDuplicates: boolean }):
            PromiseLike<{ error: { message: string } | null }>;
    };
}

const DEMO_TASKS = [
    { title: 'Keyword Research & Mapping', status: 'done', dueInDays: -7 },
    { title: 'On-Page Optimization', status: 'in_progress', dueInDays: 3 },
    { title: 'Monthly Performance Report', status: 'todo', dueInDays: 10 },
] as const;

export function createDemoSeeder(supabase: DemoSeedClient, organizationId: string) {
    // Keep the same IDs on retry, including when a write succeeds but its response is lost.
    const newRow = () => ({ id: crypto.randomUUID(), organization_id: organizationId });
    const clients = [
        { ...newRow(), name: 'EcoStream Energy', domain: 'ecostream.io', status: 'active' },
        { ...newRow(), name: 'Luxe Real Estate', domain: 'luxehomes.com', status: 'active' },
        { ...newRow(), name: 'PetPalace', domain: 'petpalace.shop', status: 'active' },
    ];
    // The legacy projects table is still written so older readers keep a row.
    // Client pages, the sidebar, and /workspace read campaign_initiatives.
    const projects = clients.map(client => ({
        ...newRow(),
        client_id: client.id,
        name: `${client.name} SEO`,
        settings: { target_region: 'US', language: 'en' },
    }));
    const initiatives = clients.map(client => ({
        ...newRow(),
        client_id: client.id,
        title: `${client.name} SEO`,
        state: 'in_progress',
        priority: 2,
        phase: 'foundation',
        category: 'on_page',
    }));
    const now = Date.now();
    const dueDate = (days: number) => new Date(now + days * 24 * 60 * 60 * 1000).toISOString();
    const tasks = clients.flatMap((client, index) => {
        const project = projects[index];
        const initiative = initiatives[index];
        return DEMO_TASKS.map(task => ({
            ...newRow(),
            client_id: client.id,
            project_id: project.id,
            initiative_id: initiative.id,
            title: task.title,
            status: task.status,
            due_date: dueDate(task.dueInDays),
        }));
    });
    const month = new Date(now).toISOString().slice(0, 7);
    const plans = clients.map(client => ({
        ...newRow(),
        client_id: client.id,
        month,
        weeks: [
            { title: 'Week 1', tasks: ['Technical Audit', 'GA4 Check'] },
            { title: 'Week 2', tasks: ['Link Building', 'Blog 1'] },
            { title: 'Week 3', tasks: ['On-page Refinements'] },
            { title: 'Week 4', tasks: ['Reporting'] },
        ],
    }));
    const writes = [
        ['clients', clients],
        ['projects', projects],
        ['campaign_initiatives', initiatives],
        ['tasks', tasks],
        ['monthly_plans', plans],
    ] as const;

    return async () => {
        for (const [table, rows] of writes) {
            const { error } = await supabase.from(table).upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
            if (error) return { success: false as const, error: `${table}: ${error.message}` };
        }
        return { success: true as const };
    };
}
