export function workWeek(now: Date) {
    const local = now.toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' });
    const date = new Date(local + 'T00:00Z');
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => new Date(date.getTime() + i * 86400000).toISOString().slice(0, 10));
}

export function activeCoverageFilter(organizationId: string) {
    return { organization_id: organizationId, client_status: 'active' };
}

export function sourceCheck(status: string | null, last: string | null, now: number) {
    if (status === null) return 'Not connected';
    if (status === 'pending_setup') return 'Setup in progress';
    if (status === 'error') return 'Sync error';
    if (status === 'disconnected') return 'Disconnected';
    if (status !== 'active') return 'Unverified';
    const at = Date.parse(last || '');
    if (!Number.isFinite(at) || at > now) return 'Unverified';
    return now - at > 48 * 3600000 ? 'Last sync over 48 hours ago' : 'Recent sync';
}

export function coverage(rows: { hours: number; linked: boolean }[]) {
    const linked = rows.filter((r) => r.linked).length;
    return {
        linked,
        missing: rows.length - linked,
        percent: rows.length ? Math.round((100 * linked) / rows.length) + '%' : '—',
        hours: rows.reduce((s, r) => s + Math.round(r.hours * 100), 0) / 100,
    };
}
