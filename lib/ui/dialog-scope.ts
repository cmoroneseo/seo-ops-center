/**
 * Portaled dialogs render on document.body, outside the redesigned shell.
 * Classic pages and Classic islands inside the redesign keep their own canvas.
 * Everywhere else, the portal has to carry the same preview scope so tokens,
 * type, and the light/dark switch still apply.
 */
export function previewScopeElement(anchor: Element | null): HTMLElement | null {
    if (!anchor) return null;
    const preview = anchor.closest('.ops-preview');
    if (!preview || preview.nodeType !== 1) return null;
    const staff = anchor.closest('.staff-canvas');
    if (staff && preview.contains(staff)) return null;
    return preview as HTMLElement;
}

/** Scope classes for the portal wrapper. Layout classes on the shell stay behind. */
export function previewPortalClass(scope: Element): string {
    return scope.classList.contains('ops-cobalt') ? 'ops-preview ops-cobalt' : 'ops-preview';
}
