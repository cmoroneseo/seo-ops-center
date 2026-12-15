import type { ImpactModel } from '@/lib/change-log/types';

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
export function TestEvidence({ impact, overlap, multiple }: {
    impact: ImpactModel; overlap: boolean; multiple: boolean;
}) {
    if (!impact.evidence) return null;
    const {before, after, interval, reconciled = []} = impact.evidence;
    const check = impact.checkpoints.find(row => row.days === 28);
    const reason = overlap ? 'Another change may affect the same page.'
        : !['clicks','impressions'].includes(impact.kpi) ? 'Choose clicks or impressions to estimate a range.'
        : !impact.gscConnected || !check?.ready ? 'Waiting for the 28-day Search Console check.'
        : check.lowData || check.estimate ? 'The 28-day result is an early estimate.'
        : !interval ? 'Requires 28 complete days on each side and variation between weeks.' : null;
    const difference = before.total != null && after.total != null ? after.total - before.total : null;
    return (
        <div className="grid gap-4 md:grid-cols-2">
            <section className="space-y-2 rounded-lg border border-border bg-card text-sm">
                <h3>Search Console · 28-day confidence</h3>
                {reason || !interval ? <p>{reason}</p> : <>
                    <p className="text-xl font-semibold">{number.format(interval.low)} to {number.format(interval.high)} {impact.kpi} per day</p>
                    <p>Approximate 95% interval for the change in daily {impact.kpi} on tested pages. {interval.low <= 0 && interval.high >= 0 ? 'The range includes zero.' : 'The range excludes zero.'}</p>
                    <details className="text-muted-foreground">
                        <summary className="cursor-pointer">How to read this range</summary>
                        Four weekly averages before and four after launch, excluding launch day. This exploratory t interval assumes independent weeks and roughly normal weekly averages. Trends and seasonality can distort it. It measures raw movement, without adjusting for control pages or establishing causation.
                    </details>
                </>}
            </section>
            <section className="space-y-2 rounded-lg border border-border bg-card text-sm">
                <h3>GA4 · Organic key events</h3>
                {!impact.ga4Connected ? <p>Connect GA4 to measure landing page events.</p>
                    : multiple ? <p>Review individual landing pages to avoid combining incomplete event histories.</p>
                    : <>
                        <div className="grid grid-cols-2 gap-3">
                            {[before, after].map((period,i) => <div key={i}>
                                <span className="text-xs text-muted-foreground">{i ? 'After' : 'Before'} · {period.days}/28 days</span>
                                <strong className="block text-xl">{period.total == null ? '—' : number.format(period.total)}</strong>
                            </div>)}
                        </div>
                        <p>{difference == null ? 'Waiting for complete landing page data.' : (difference > 0 ? '+' : '') + number.format(difference) + ' events over 28 days.'}</p>
                        {reconciled.length > 0 && <details className="text-xs text-muted-foreground">
                            <summary className="cursor-pointer">How we verified zero events on {reconciled.length} {reconciled.length === 1 ? 'day' : 'days'}</summary>
                            GA4 had no row for this page. Other landing pages accounted for all reported organic sessions and events on these dates, including days with no organic activity. {reconciled.join(', ')}
                        </details>}
                        <p className="text-xs text-muted-foreground">Counts events, including repeat actions. Excludes launch day.</p>
                    </>}
            </section>
        </div>
    );
}
