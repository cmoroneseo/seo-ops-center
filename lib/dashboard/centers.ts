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

export function shiftWeek(monday: string, direction: -1 | 1) {
    const date = new Date(monday + 'T00:00Z');
    date.setUTCDate(date.getUTCDate() + direction * 7);
    return date.toISOString().slice(0, 10);
}

export function reviewWeek(current: string[], requested?: string) {
    if (!requested) return current;
    if (typeof requested !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(requested) ||
        requested > current[0] || requested < '0001-01-01') return null;
    const date = new Date(requested + 'T12:00Z');
    if (!Number.isFinite(date.getTime())) return null;
    const week = workWeek(date);
    return week[0] === requested ? week : null;
}

export function teamHours(rows: { memberId: string; member: string; date: string; hours: number }[]) {
    const team = new Map<string, { name: string; days: Map<string, number>; total: number }>();
    for (const row of rows) {
        const person = team.get(row.memberId) ?? { name: row.member, days: new Map<string, number>(), total: 0 };
        const units = Math.round(row.hours * 100);
        person.days.set(row.date, (person.days.get(row.date) ?? 0) + units);
        person.total += units;
        team.set(row.memberId, person);
    }
    return team;
}
