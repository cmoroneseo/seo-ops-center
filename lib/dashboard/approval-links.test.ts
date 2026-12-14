import assert from 'node:assert/strict';
import it from 'node:test';
import { approvalBack } from './approval-links';
import { reportWindow } from './report-window';

it('returns to the actual client with only supported filters', () => {
    const params = new URLSearchParams(
        'from=workspace&days=7&review=waiting&reviewType=blog&reviewQ=A%26B&client=wrong&next=https://example.com',
    );
    assert.deepEqual(
        approvalBack('abc', params).href,
        '/workspace/abc?tab=overview&studio=approvals&days=7&review=waiting&reviewType=blog&reviewQ=A%26B',
    );
    assert.deepEqual(approvalBack(undefined, params).href, '/approvals');
    assert.deepEqual(approvalBack('abc', new URLSearchParams()).href, '/approvals');
    assert.deepEqual(
        approvalBack('abc', new URLSearchParams('from=workspace&review=no&reviewType=constructor')).href,
        '/workspace/abc?tab=overview&studio=approvals',
    );
});

it('keeps six calendar months with gaps and real zero readings across a year boundary', () => {
    const history = ['2026-04', '2025-12', '2025-09'].map((month) => ({
        month,
        data: { organic_clicks: 0 },
    }));
    const points = reportWindow(history, '2026-03');
    assert.deepEqual(
        points.map((p) => p.month),
        ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03'],
    );
    assert.deepEqual(
        points.map((p) => p.data?.organic_clicks),
        [undefined, undefined, 0, undefined, undefined, undefined],
    );
    assert.deepEqual(reportWindow(history, '2026-04').at(-1)?.data?.organic_clicks, 0);
    assert.deepEqual(reportWindow(history, '2026-13'), []);
});
