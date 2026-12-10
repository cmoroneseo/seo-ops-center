import assert from 'node:assert/strict';
import test from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DeliverablesTimeline } from '@/components/deliverables-timeline/DeliverablesTimeline';
import { contractMonth } from './months';
import { IMPORT_LABEL, type Timeline } from './types';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const launch = '2026-06-04';
const hrig: Timeline = {
    launch, today: '2026-12-10', firstTermFrom: '2026-12-04', hasPieces: true,
    terms: [{ effectiveFrom: '2026-12-04', piecesPerMonth: 1, supersededAt: null }],
    settings: { publisher: 'team', publisherAssigneeId: 'abel', paceFrom: null },
    months: Array.from({ length: 7 }, (_, index) => {
        const month = contractMonth(launch, index + 1);
        return {
            ...month, owed: index === 6 ? 1 : null,
            pieces: [{
                id: String(index), contractMonthStart: month.start, title: index ? `Title ${index + 1}` : 'Folded title',
                contentType: 'blog', stage: index < 4 ? 'published' : 'delivered', origin: 'import', sourceLabel: IMPORT_LABEL,
                importedDate: null,
            }],
        };
    }),
};

function render(timeline: Timeline) {
    return renderToStaticMarkup(createElement(DeliverablesTimeline, { timeline, clientId: 'client-id' }));
}

test('the read-only answer, complete strip and last six cards render for HRIG', () => {
    const html = render(hrig);
    assert.match(html, /Where things stand · M7 of the contract, 24 days left/);
    assert.match(html, /7 of 7 marked delivered\.<span[^>]*> 3 aren&#x27;t live yet\./);
    assert.equal(html.match(/aria-label="Contract month strip"/g)?.length, 1);
    assert.match(html, /aria-label="Month 1, Jun 4 – Jul 3, 1 live/);
    assert.match(html, /Earlier · M1/);
    assert.match(html, /Show all 7/);
    assert.doesNotMatch(html, /Folded title/);
    assert.match(html, /Imported history/);
    assert.match(html, /Owed unknown before Dec 4, 2026/);
    assert.doesNotMatch(html, /Create .*publish tasks|Change stage|On track|At risk|Behind|Met late/);
});

test('the empty states use the existing launch editor and leave an unknown count open', () => {
    const empty = render({ ...hrig, launch: null, months: [] });
    assert.match(empty, /No contract months yet/);
    assert.match(empty, /href="\/workspace\/client-id\?tab=overview&amp;setup=details"/);
    assert.match(empty, /Set launch date/);

    const unknown = render({
        ...hrig, firstTermFrom: null, terms: [],
        months: hrig.months.map(month => ({ ...month, owed: null })),
    });
    assert.match(unknown, /Set content owed per month/);
    assert.doesNotMatch(unknown, /7 of 7 marked delivered/);
});
