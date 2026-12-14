type Area = 'tasks' | 'campaigns' | 'deliverables';
export function ClientWorkLinks({ id, current }: { id: string; current?: Area }) {
    const client = encodeURIComponent(id);
    return <nav className="clientWorkLinks" aria-label="Client work">
        {current !== 'tasks' && <a href={'/experience/tasks?client=' + client}>Tasks</a>}
        {current !== 'campaigns' && <a href={'/experience/campaigns?client=' + client}>Campaigns</a>}
        {current !== 'deliverables' && <a href={'/experience/deliverables?client=' + client}>Deliverables</a>}
        <a href={'/workspace/' + client + '?tab=campaign-workspace&campaignView=work'}>Monthly work</a>
        <a href={'/workspace/' + client + '?tab=content'}>Content</a>
    </nav>;
}
