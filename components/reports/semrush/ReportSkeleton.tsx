import { Card } from '@/components/ui/card';

export function ReportSkeleton() {
    return (
        <div role="status" className="space-y-4">
            <span className="sr-only">Loading keyword rankings…</span>
            <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
                <div className="h-8 w-56 max-w-full rounded-md bg-muted" />
                <div className="h-4 w-40 rounded-md bg-muted" />
                <Card className="h-64 p-4 shadow-none">
                    <div className="h-4 w-32 rounded bg-muted" />
                    <div className="flex-1 rounded bg-muted/50" />
                </Card>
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
