// Stable UUIDv8 for the single owner shortcut. Other tasks linked to the same
// deliverable still get independent IDs. The tasks primary key arbitrates races.
export async function productionTaskId(org: string, client: string, deliverable: string) {
    const name = JSON.stringify(['seo-ops/production-task/v1', org, client, deliverable]);
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name)));
    bytes[6] = (bytes[6] & 0x0f) | 0x80;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
