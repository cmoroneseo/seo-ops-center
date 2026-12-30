import type { ClientSetupScope } from '@/lib/client-setup';
import { DeliverablesScopeList } from '@/components/workspace/DeliverablesScopeList';

export function PromisedDeliverables({ scope, name }: { scope?: ClientSetupScope | null; name?: string }) {
    if (scope?.mode !== 'deliverables') return null;
    return (
        <article>
            <h2>{name && `${name} · `}Promised deliverables</h2>
            <div className="px-5 pb-3">
                <DeliverablesScopeList lines={scope.deliverables ?? []} />
            </div>
        </article>
    );
}
