import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const approved = readFileSync(new URL('../../app/(dashboard)/approved.css', import.meta.url), 'utf8');
const catchup = readFileSync(new URL('../../components/approved/catchup.css', import.meta.url), 'utf8');

test('catch-up tokens stay scoped to the new screens and leave approved.css unchanged by catch-up rules', () => {
    assert.equal(approved.includes('.catchup'), false);
    assert.match(catchup, /\.catchupScope/);
    assert.match(catchup, /#104cfa/i);
    assert.match(catchup, /#7d889a/i);
    assert.match(catchup, /outline: 3px solid var\(--catchup-accent\)/);
    assert.match(catchup, /outline-offset: 2px/);
    assert.equal(catchup.includes('.approved'), false);
    assert.match(catchup, /--primary: #104cfa/);
    assert.equal(catchup.includes('var(--primary)'), false);
    assert.match(catchup, /--catchup-canvas: #f6f8fc/);
    assert.match(catchup, /--catchup-surface: #ffffff/);
    assert.match(catchup, /\.dark \.catchupScope/);
    assert.match(catchup, /\.catchupScope > h2/);
});

test('catch-up accents stay cobalt when a parent sets a non-cobalt brand color', async () => {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM(`<!doctype html><html><head><style>
      :root { --primary: #db0a8b; --brand: #db0a8b; --ring: #db0a8b; }
      ${catchup}
    </style></head><body>
      <div style="--primary:#db0a8b;--brand:#db0a8b">
        <article class="catchupScope"><a href="https://example.com">Approval link</a></article>
        <span class="catchupBadge catching_up">Catching up</span>
      </div>
    </body></html>`);
    const link = dom.window.document.querySelector('.catchupScope a');
    const badge = dom.window.document.querySelector('.catchupBadge');
    assert.ok(link && badge);
    const scope = dom.window.document.querySelector('.catchupScope');
    assert.ok(scope);
    assert.equal(dom.window.getComputedStyle(scope).getPropertyValue('--catchup-accent').trim(), '#104cfa');
    assert.equal(dom.window.getComputedStyle(scope).getPropertyValue('--primary').trim(), '#104cfa');
    assert.equal(dom.window.getComputedStyle(badge).getPropertyValue('--catchup-accent').trim(), '#104cfa');
    assert.equal(dom.window.getComputedStyle(badge).getPropertyValue('--brand').trim(), '#104cfa');
    assert.match(catchup, /\.catchupScope a \{\s*color: var\(--catchup-accent\);/);
    dom.window.close();
});
