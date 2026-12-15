import Link from 'next/link';
import { shiftWeek } from '@/lib/dashboard/centers';
const tabs = [
    ['overview', 'Operations'],
    ['audit', 'Audit queue'],
    ['checkin', 'Weekly check-in'],
    ['measurement', 'Measurement'],
    ['event', 'Event registry'],
    ['ai', 'AI search report'],
];
export function CenterNav({ view, client, week }: { view: string; client?: string; week?: string }) {
    return (
        <nav aria-label="Operations and measurement">
            {tabs.map(([id, label]) => (
                <Link
                    key={id}
                    aria-current={id === view ? 'page' : undefined}
                    href={
                        '/operations?view=' +
                        id +
                        (week && ['overview', 'audit'].includes(id) ? '&week=' + week : '') +
                        (client && ['event', 'ai', 'audit'].includes(id)
                            ? '&subject=' + encodeURIComponent(client)
                            : '')
                    }
                >
                    {label}
                </Link>
            ))}
            <Link href="/timesheets">Timesheets</Link>
        </nav>
    );
}

export function WeekNav({ start, current, client }: { start: string; current: string; client?: string | null }) {
    const audit = client === undefined ? '' : '&view=audit' + (client ? '&subject=' + encodeURIComponent(client) : '');
    const href = (monday: string) => '/operations?week=' + monday + audit;
    return (
        <div className="centerTools reviewWeeks" role="group" aria-label="Review week">
            {start > '0001-01-01' && <Link href={href(shiftWeek(start, -1))}>← Previous week</Link>}
            {start < current && (
                <>
                    <Link href={href(shiftWeek(start, 1))}>Next week →</Link>
                    <Link href={href(current)}>This week</Link>
                </>
            )}
        </div>
    );
}
