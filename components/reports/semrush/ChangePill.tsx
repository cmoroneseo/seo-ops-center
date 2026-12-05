import { ArrowDown, ArrowUp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { SemrushPositionRow } from '@/lib/reports/position-tracking-semrush';
import { changeKind } from '@/lib/reports/position-tracking-semrush-ui';

export function ChangePill({ row }: { row: SemrushPositionRow }) {
    const kind = changeKind(row);
    if (kind === 'none') return <span className="text-muted-foreground">—</span>;
    if (kind === 'up' || kind === 'down') {
        const rising = kind === 'up';
        const Arrow = rising ? ArrowUp : ArrowDown;
        return (
            <Badge variant="secondary" className={rising
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                : 'bg-rose-500/10 text-rose-700 dark:text-rose-400'}>
                <Arrow aria-hidden />{rising ? 'Up' : 'Down'} {Math.abs((row.position ?? 0) - (row.priorPosition ?? 0))}
            </Badge>
        );
    }
    return <Badge variant={kind === 'same' ? 'secondary' : 'outline'} className={kind === 'same' ? undefined : 'text-muted-foreground'}>
        {{ same: 'No change', new: 'New', lost: 'Lost' }[kind]}
    </Badge>;
}
