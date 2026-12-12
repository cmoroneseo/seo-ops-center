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
    assert.match(html, /7 marked delivered/);
    assert.match(html, /4 marked published/);
    assert.match(html, /3 delivered, not marked published/);
    assert.match(html, /1 piece per contract month/);
    assert.match(html, /Effective Dec 4, 2026/);
    assert.match(html, /Imported dates do not count toward pace/);
    assert.doesNotMatch(html, /7 of 7|live yet|not started yet/);
    assert.equal(html.match(/aria-label="Contract month strip"/g)?.length, 1);
    assert.match(html, /aria-label="Month 1, Jun 4 – Jul 3, no recorded term, 1 marked published/);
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
    assert.match(unknown, /No current contract term recorded/);
    assert.match(unknown, /7 marked delivered/);
    assert.doesNotMatch(unknown, /7 of 7|Nothing owed this contract month/);
});

test('extra pieces do not increase what was owed, including zero-owed months', () => {
    const base = hrig.months.at(-1)!;
    const extra = { ...base.pieces[0], id: 'native', origin: 'app' as const, stage: 'published' as const };
    for (const owed of [0, 1]) {
        const html = render({ ...hrig, months: [{ ...base, owed, pieces: [...base.pieces, extra] }] });
        assert.match(html, /2 marked delivered/);
        assert.match(html, /1 marked published/);
        assert.match(html, /1 delivered, not marked published/);
        assert.match(html, owed === 0 ? /Nothing owed this contract month/ : /1 piece per contract month/);
        assert.doesNotMatch(html, /2 of 2|not started yet|live yet/);
    }
});

test('missing records and non-final records are not claims about work starting', () => {
    const prior = { ...hrig.months[0], owed: null, pieces: [] };
    const current = { ...hrig.months.at(-1)!, owed: 3, pieces: [{ ...hrig.months.at(-1)!.pieces[0], stage: 'draft' as const }] };
    const html = render({ ...hrig, months: [prior, current] });
    assert.match(html, /No pieces recorded/);
    assert.match(html, /3 pieces per contract month/);
    assert.match(html, /1 other recorded/);
    assert.match(html, /0 marked delivered/);
    assert.doesNotMatch(html, /not started yet|not delivered yet/);
});
