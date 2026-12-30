import { roundHours } from '@/lib/hour-format';
import { isSeoCatchupEnabledForClient } from './feature-flag';
import type { CatchupLedger } from './ledger';

export function allowanceFromLedger(ledger: CatchupLedger | null | undefined, month: string, todayMonth: string) {
    if (!ledger || month !== todayMonth) return 0;
    const open = ledger.balances.find(balance => balance.status !== 'closed');
    return roundHours(open?.allocation?.allowanceHours ?? 0);
}

export async function fetchCatchupAllowance(clientId: string, month: string, todayMonth: string) {
    if (!isSeoCatchupEnabledForClient(clientId) || month !== todayMonth) return 0;
    try {
        const response = await fetch(`/api/clients/${clientId}/catchup`, { cache: 'no-store' });
        if (!response.ok) return 0;
        return allowanceFromLedger(await response.json(), month, todayMonth);
    } catch {
        return 0;
    }
}
