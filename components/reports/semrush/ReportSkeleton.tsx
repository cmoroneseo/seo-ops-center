import { Card } from '@/components/ui/card';

export function ReportSkeleton() {
    return (
        <div role="status" className="space-y-4">
            <span className="sr-only">Loading Semrush rankings…</span>
            <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
                <div className="h-8 w-56 max-w-full rounded-md bg-muted" />
                <div className="h-4 w-40 rounded-md bg-muted" />
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
                    {Array.from({ length: 7 }, (_, index) => (
                        <Card key={index} className="gap-2 p-4 shadow-none">
                            <div className="h-3 w-20 max-w-full rounded bg-muted" />
                            <div className="h-6 w-12 rounded bg-muted" />
                        </Card>
                    ))}
                </div>
                <Card className="gap-0 py-0 shadow-none">
                    {Array.from({ length: 6 }, (_, index) => (
                        <div key={index} className="grid grid-cols-5 gap-4 border-b border-border p-3 last:border-b-0">
                            {Array.from({ length: 5 }, (_, column) => <div key={column} className="h-4 rounded bg-muted" />)}
                        </div>
                    ))}
                </Card>
            </div>
        </div>
    );
}
