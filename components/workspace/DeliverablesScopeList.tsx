import { lineToCommitment, type DeliverablePlanLine } from '@/lib/deliverables-plan/types';

const cadenceSuffix = { monthly: '/ month', quarterly: '/ quarter', one_time: 'one-time' };

export function DeliverablesScopeList({ lines }: { lines: DeliverablePlanLine[] }) {
    return (
        <dl className="divide-y text-sm">
            {lines.map(line => (
                <div key={line.id} className="flex items-baseline justify-between gap-3 py-2">
                    <dt className="min-w-0 [overflow-wrap:anywhere]">{lineToCommitment(line).title}</dt>
                    <dd className="shrink-0 font-medium tabular-nums">
                        {Number.isFinite(line.quantity) ? line.quantity : '—'} {cadenceSuffix[line.cadence]}
                    </dd>
                </div>
            ))}
        </dl>
    );
}
