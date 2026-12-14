import { useSearchParams } from 'next/navigation';
import { approvalBack } from '@/lib/dashboard/approval-links';

export function useApprovalBack(clientId?: string) {
  return approvalBack(clientId, useSearchParams());
}
