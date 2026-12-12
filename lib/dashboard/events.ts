import { parseGtmEventsSnapshot } from '../reports/gtm-events';
import type { ReportSectionsField } from '../reports/blocks';

export function eventSummary(sections: ReportSectionsField | undefined, month: string) {
    if (!sections || Array.isArray(sections) || sections.version !== 2 || !Array.isArray(sections.blocks))
        return null;
    for (const block of sections.blocks) {
        if (block?.type !== 'gtm_events') continue;
        const saved = parseGtmEventsSnapshot(block.props?.snapshot);
        if (!saved || saved.reportMonth !== month || !Number.isFinite(Date.parse(saved.capturedAt))) continue;
        const { totalEvents, tagEvents } = saved.kpis;
        const captured = new Date(saved.capturedAt).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            timeZone: 'UTC',
        });
        const note =
            tagEvents.source === 'gtm' && tagEvents.tagsRecorded != null && tagEvents.tagsActive != null
                ? tagEvents.tagsRecorded + ' of ' + tagEvents.tagsActive + ' active GTM tags recorded events'
                : tagEvents.source === 'saved_list'
                  ? 'Saved event list'
                  : 'Tag coverage unavailable';
        return (
            totalEvents.current.toLocaleString('en-US') +
            ' GA4 events · ' +
            note +
            ' · Captured ' +
            captured +
            ' UTC'
        );
    }
    return null;
}
