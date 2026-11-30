type DemoTable = 'clients' | 'projects' | 'tasks' | 'monthly_plans';
type DemoRow = { id: string; organization_id: string; [key: string]: unknown };

interface DemoSeedClient {
    from(table: DemoTable): {
        upsert(rows: DemoRow[], options: { onConflict: string; ignoreDuplicates: boolean }):
            PromiseLike<{ error: { message: string } | null }>;
    };
}

export function createDemoSeeder(supabase: DemoSeedClient, organizationId: string) {
    // Keep the same IDs on retry, including when a write succeeds but its response is lost.
    const newRow = () => ({ id: crypto.randomUUID(), organization_id: organizationId });
    const clients = [
        { ...newRow(), name: 'EcoStream Energy', domain: 'ecostream.io', status: 'active' },
        { ...newRow(), name: 'Luxe Real Estate', domain: 'luxehomes.com', status: 'active' },
        { ...newRow(), name: 'PetPalace', domain: 'petpalace.shop', status: 'active' },
    ];
    const projects = clients.map(client => ({
        ...newRow(),
        client_id: client.id,
        name: `${client.name} SEO Main`,
        settings: { target_region: 'US', language: 'en' },
    }));
    const now = Date.now();
    const dueDate = (days: number) => new Date(now + days * 24 * 60 * 60 * 1000).toISOString();
    const tasks = projects.flatMap(project => [
        { ...newRow(), project_id: project.id, title: 'Keyword Research & Mapping', status: 'done', due_date: dueDate(-7) },
        { ...newRow(), project_id: project.id, title: 'On-Page Optimization', status: 'in_progress', due_date: dueDate(3) },
        { ...newRow(), project_id: project.id, title: 'Monthly Performance Report', status: 'todo', due_date: dueDate(10) },
    ]);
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
        ['tasks', tasks],
        ['monthly_plans', plans],
    ] as const;

    return async () => {
        for (const [table, rows] of writes) {
            const { error } = await supabase.from(table).upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
            if (error) return { success: false, error: error.message };
        }
        return { success: true };
    };
}
