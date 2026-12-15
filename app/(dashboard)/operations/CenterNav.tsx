import Link from 'next/link';
const tabs = [
    ['overview', 'Operations'],
    ['audit', 'Audit queue'],
    ['checkin', 'Weekly check-in'],
    ['measurement', 'Measurement'],
    ['event', 'Event registry'],
    ['ai', 'AI search report'],
];
export function CenterNav({ view, client }: { view: string; client?: string }) {
    return (
        <nav aria-label="Operations and measurement">
            {tabs.map(([id, label]) => (
                <Link
                    key={id}
                    aria-current={id === view ? 'page' : undefined}
                    href={
                        '/operations?view=' +
                        id +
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
