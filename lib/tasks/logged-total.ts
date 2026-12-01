/**
 * Time Logged header. One decimal hid a 0.01h entry as "0.0h logged"
 * next to a row that still showed 0.01h. Minutes match the entry's active time.
 */
export function formatLoggedTotal(hours: number): string {
    if (!Number.isFinite(hours) || hours <= 0) return '0m logged';
    const minutes = Math.max(1, Math.round(hours * 60));
    const wholeHours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    if (wholeHours === 0) return `${remainder}m logged`;
    if (remainder === 0) return `${wholeHours}h logged`;
    return `${wholeHours}h ${remainder}m logged`;
}
