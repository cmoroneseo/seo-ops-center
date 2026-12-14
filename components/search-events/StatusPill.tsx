import { statusLabel, type SearchEvent, type SearchEventStatus } from '@/lib/search-events/model';
import { cn } from '@/lib/utils';

const TONE: Record<SearchEventStatus, string> = {
    rolling_out: 'bg-amber-500/10 text-amber-700 border-amber-500/25',
    complete: 'bg-muted text-muted-foreground border-border',
    announced: 'bg-sky-500/10 text-sky-700 border-sky-500/20',
};

export function StatusPill({ event, className }: { event: Pick<SearchEvent, 'kind' | 'status' | 'source'>; className?: string }) {
    return (
        <span className={cn('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium', TONE[event.status], className)}>
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {statusLabel(event)}
        </span>
    );
}
