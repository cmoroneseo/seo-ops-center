/** Confirmation shown before a live client link is revoked by archiving. */
export function archiveApprovalCopy(liveLink: boolean) {
  return liveLink
    ? 'Archive this approval? The client link will stop working. You can restore it later, and the old link stays off.'
    : 'Archive this approval? It leaves the active list. You can restore it later.';
}

export function approvalLinkIsLive(state: string | null | undefined) {
  return state === 'active' || state === 'expiring';
}
