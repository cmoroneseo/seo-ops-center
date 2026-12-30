'use client';

import { formatHourAmount, formatHoursAgainstQuota } from '@/lib/hour-format';
import { useCatchupStatuses } from './CatchupStatusBadge';

export function CatchupHoursStatus({ clientId, variant }: { clientId: string; variant: 'card' | 'inline' }) {
    const row = useCatchupStatuses()[clientId];
    if (!row || row.budgetHours == null || row.loggedHours == null) return null;
    const quota = formatHoursAgainstQuota(row.loggedHours, row.budgetHours);
    const over = row.overBudget ? `Over budget by ${formatHourAmount(row.overBudgetHours ?? 0)}h` : null;
    const within = row.withinAllowance ? 'Within catch-up allowance' : null;
    const label = over ?? within ?? (row.loggedHours > (row.normalHours ?? 0) ? 'On monthly budget' : 'Within monthly budget');
    if (variant === 'inline') {
        return (
            <span className={'catchupHoursInline' + (row.overBudget ? ' over' : row.withinAllowance ? ' within' : '')}>
                {quota}
            </span>
        );
    }
    return (
        <div className="catchupHours">
            <p className="catchupMuted">Monthly hours</p>
            <strong>{quota}</strong>
            <p className={'catchupHoursStatus' + (row.overBudget ? ' over' : row.withinAllowance ? ' within' : '')}>{label}</p>
            {row.allowanceHours ? (
                <p className="catchupMuted">
                    Normal budget {formatHourAmount(row.normalHours ?? 0)}h plus {formatHourAmount(row.allowanceHours)}h catch-up allowance.
                    Hours inside that allowance do not count as over budget.
                </p>
            ) : null}
        </div>
    );
}
