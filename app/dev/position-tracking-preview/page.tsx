import { notFound } from 'next/navigation';
import { fixtureClient, fixtureDates, fixtureLocations, fixturePrepared, fixtureSite } from '@/components/reports/semrush/fixture';
import { ReportSkeleton } from '@/components/reports/semrush/ReportSkeleton';
import { ReportToolbar } from '@/components/reports/semrush/ReportToolbar';
import { SemrushReportView } from '@/components/reports/semrush/SemrushReportView';
import { snapRange } from '@/lib/reports/position-tracking-semrush-range';
import { buildSemrushReport } from '@/lib/reports/position-tracking-semrush-summary';
import { checkRangeLabel, rankingsPrintTitle } from '@/lib/reports/position-tracking-semrush-ui';

type PreviewParams = { print?: string; state?: string; locations?: string };

function previewRange() {
    return snapRange(fixtureDates, 'last_month', '2026-12-04');
}

export async function generateMetadata() {
    if (process.env.NODE_ENV === 'production') return {};
    const range = previewRange();
    return { title: range ? rankingsPrintTitle(fixtureClient, range.priorDate, range.currentDate) : 'Position Tracking preview' };
}

export default async function PositionTrackingPreview({ searchParams }: { searchParams: Promise<PreviewParams> }) {
    if (process.env.NODE_ENV === 'production') notFound();
    const params = await searchParams;
    const print = params.print === '1';
    const locations = params.locations === '1' ? fixtureLocations.slice(0, 1) : fixtureLocations;
    const campaigns = locations.map(location => location.campaign);
    const preset = 'last_month';
    const range = previewRange();
    if (!range) notFound();
    const report = buildSemrushReport({ clientName: fixtureClient, site: fixtureSite, ...range, locations });

    return (
        <main className="staff-canvas min-h-screen">
            <div className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
                {!print && <ReportToolbar campaigns={campaigns} selectedIds={campaigns.map(campaign => campaign.id)} dates={fixtureDates} preset={preset} range={range} />}
                {params.state === 'loading' ? <ReportSkeleton />
                    : <SemrushReportView report={report} locations={locations} dateLabel={checkRangeLabel(range)} prepared={fixturePrepared} print={print} />}
            </div>
        </main>
    );
}
