export interface ContractMonth {
    number: number;
    start: string;
    end: string;
}

const pacificDate = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function pacificToday(now = new Date()): string {
    const parts = Object.fromEntries(pacificDate.formatToParts(now).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
}

function daysInMonth(year: number, month: number): number {
    if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
    return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function dateString(year: number, month: number, day: number): string {
    return [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

export function isDateString(date: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const [year, month, day] = date.split('-').map(Number);
    return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function launchAnchor(client: { launch_date: string | null; launch_date_override: string | null }): string | null {
    return client.launch_date_override ?? client.launch_date;
}

export function contractMonthStart(launch: string, number: number): string {
    const [year, month, day] = launch.split('-').map(Number);
    const index = month + number - 2;
    const startYear = year + Math.floor(index / 12);
    const startMonth = index % 12 + 1;
    return dateString(startYear, startMonth, Math.min(day, daysInMonth(startYear, startMonth)));
}

function previousDay(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    if (day > 1) return dateString(year, month, day - 1);
    const previousYear = month === 1 ? year - 1 : year;
    const previousMonth = month === 1 ? 12 : month - 1;
    return dateString(previousYear, previousMonth, daysInMonth(previousYear, previousMonth));
}

export function contractMonth(launch: string, number: number): ContractMonth {
    return { number, start: contractMonthStart(launch, number), end: previousDay(contractMonthStart(launch, number + 1)) };
}

export function contractMonthNumberForCalendarMonth(launch: string, calendarMonth: string): number {
    const [year, month] = calendarMonth.split('-').map(Number);
    const [launchYear, launchMonth] = launch.split('-').map(Number);
    return (year - launchYear) * 12 + month - launchMonth + 1;
}

export function currentMonth(launch: string, today = pacificToday()): ContractMonth | null {
    if (today < launch) return null;
    const number = contractMonthNumberForCalendarMonth(launch, today);
    return contractMonth(launch, today < contractMonthStart(launch, number) ? number - 1 : number);
}

export function daysBetweenDates(start: string, end: string): number {
    // Convert civil dates to day numbers without using a time zone.
    function dayNumber(date: string) {
        const [year, month, day] = date.split('-').map(Number);
        const priorYears = year - 1;
        let days = priorYears * 365 + Math.floor(priorYears / 4) - Math.floor(priorYears / 100) + Math.floor(priorYears / 400);
        for (let earlierMonth = 1; earlierMonth < month; earlierMonth++) days += daysInMonth(year, earlierMonth);
        return days + day;
    }
    return dayNumber(end) - dayNumber(start);
}
