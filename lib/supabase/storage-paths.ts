export function clientLogoPath(organizationId: string, clientId: string, fileName: string): string {
    const ext = fileName.split('.').pop() ?? 'jpg';
    return `${organizationId}/${clientId}/logo.${ext}`;
}

export function campaignScreenshotPath(organizationId: string, fileName: string): string {
    const ext = fileName.split('.').pop() ?? 'png';
    return `${organizationId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
}
