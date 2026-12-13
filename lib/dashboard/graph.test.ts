import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../../components/approved/Graph';

function chart(a: number[], metric = 0, b: number[] = []) {
    const dates = a.map((_, i) => '2026-06-0' + (i + 1));
    const stats = Array.from({ length: 4 }, () => ({ a, b, value: a[0] }));
    const html = renderToStaticMarkup(React.createElement(Graph, { dates, stats, metric, onMetric: () => {}, previousLabel: 'Prior', currentLabel: 'Current' }));
    const labels = Array.from(html.matchAll(/class="axis"[^>]*>([^<]+)/g), match => match[1]);
    assert.equal(html.match(/h1000/g)?.length, labels.length);
    assert.doesNotMatch(html, /NaN|Infinity/);
    return { labels, html };
}

describe('performance chart scale', () => {
    it('aligns clicks with whole grid steps across both periods', () => {
        const { labels, html } = chart([0, 1, 2, 3, 2, 1, 0], 0, [4, 2, 1, 1, 0, 1, 0]);
        assert.deepEqual(labels, ['4', '3', '2', '1', '0']);
        assert.match(html, /M0,200 L[0-9.]+,150 L[0-9.]+,100 L500,50/);
    });

    it('keeps a nonzero lower bound', () => {
        assert.deepEqual(chart([1, 2, 3, 4, 5, 4, 2]).labels, ['5', '4', '3', '2', '1']);
    });

    it('gives a flat zero series a finite domain', () => {
        assert.deepEqual(chart([0, 0, 0]).labels, ['1', '0']);
    });

    it('avoids half steps for impressions and retains large count spacing', () => {
        assert.deepEqual(chart([0, 9], 1).labels, ['10', '8', '6', '4', '2', '0']);
        assert.deepEqual(chart([0, 1200], 1).labels, ['1,200', '1,000', '800', '600', '400', '200', '0']);
    });

    it('keeps inverted position and percentage scales fractional', () => {
        assert.deepEqual(chart([1, 1.5], 2).labels, ['1.0', '1.1', '1.2', '1.3', '1.4', '1.5']);
        assert.deepEqual(chart([0, 0.005], 3).labels, ['0.5%', '0.4%', '0.3%', '0.2%', '0.1%', '0.0%']);
    });
});
