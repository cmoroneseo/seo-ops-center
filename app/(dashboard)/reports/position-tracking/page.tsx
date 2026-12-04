import { PositionTrackingReport } from '@/components/reports/PositionTrackingReport';
import { keywordTrackingEnabled } from '@/lib/keyword-tracking/flag';
import { isUuid } from '@/lib/reports/access';

export const metadata = { title: 'Position Tracking Report' };

export default async function PositionTrackingReportPage({
    searchParams,
}: {
    searchParams: Promise<{ client?: string | string[] }>;
}) {
    const { client } = await searchParams;
    return <PositionTrackingReport enabled={keywordTrackingEnabled()} initialClientId={isUuid(client) ? client : ''} />;
}
