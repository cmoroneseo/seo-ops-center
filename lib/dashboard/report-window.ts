type Reading = { month: string; data: Record<string, unknown> };

// Missing months break the trend line. Never substitute another month for the report period.
export function reportWindow(history: Reading[], period: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return [];
    const [year, month] = period.split('-').map(Number);
    const byMonth = new Map(history.map((row) => [row.month, row.data]));
    return Array.from({ length: 6 }, (_, index) => {
        const key = new Date(Date.UTC(year, month - 6 + index, 1)).toISOString().slice(0, 7);
        return { month: key, data: byMonth.get(key) };
    });
}
