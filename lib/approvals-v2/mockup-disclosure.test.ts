import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { renderMockupViewer } from './mockup-viewer';

const versionId = '44444444-4444-4444-8444-444444444444';
const page = `<main>
  <h1>Questions</h1>
  <details id="included">
    <summary>What is included? <span>Show</span></summary>
    <p>A longer answer that must become visible.</p>
  </details>
  <details id="billing">
    <summary>How does billing work?</summary>
    <p>Billing is monthly.</p>
  </details>
  <a href="https://example.com/pricing">Pricing</a>
  <form action="https://example.com/send"><button type="submit">Send</button></form>
  <footer>Footer</footer>
</main>`;

// Closed-shadow hit testing is stubbed: jsdom does not lay out the measurement tree.
function mount(review?: { canWrite?: boolean; client?: boolean }) {
  const aim: { node: Element | null } = { node: null };
  let copy: ShadowRoot | undefined;
  const dom = new JSDOM(renderMockupViewer({
    html: page,
    nonce: 'disclosure',
    desktopPng: '/preview.png',
    ...(review ? { review: { versionId, canWrite: review.canWrite ?? true, client: review.client } } : {}),
  }), {
    runScripts: 'dangerously',
    beforeParse(window) {
      const attach = window.HTMLElement.prototype.attachShadow;
      window.HTMLElement.prototype.attachShadow = function (options: ShadowRootInit) {
        assert.equal(options.mode, 'closed');
        const root = attach.call(this, options);
        copy = root;
        root.elementsFromPoint = () => aim.node ? [aim.node] : [];
        return root;
      };
      Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 1440 });
      Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get: () => 900 });
      Object.defineProperty(window.HTMLElement.prototype, 'scrollHeight', {
        get() { return 1500 + (this.querySelectorAll?.('details[open]').length ?? 0) * 400; },
      });
      window.fetch = (async () => Response.json({ comments: [] })) as typeof fetch;
    },
  });
  const doc = dom.window.document;
  const frame = () => doc.getElementById('mockup') as HTMLIFrameElement;
  const details = (id: string) => copy!.querySelector<HTMLDetailsElement>('#' + id)!;
  const click = (node: Element | null, init: MouseEventInit = {}) => {
    aim.node = node;
    doc.getElementById('scaled')!.dispatchEvent(new dom.window.MouseEvent('click', {
      bubbles: true, cancelable: true, clientX: 48, clientY: 96, ...init,
    }));
  };
  const frameDetails = (id: string) => new JSDOM(frame().getAttribute('srcdoc')!).window.document.getElementById(id) as HTMLDetailsElement;
  return { dom, doc, copy: () => copy, frame, details, click, frameDetails };
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve));
}

test('staff browse mode toggles FAQ disclosures, resizes, and keeps pin, highlight, and sandbox behavior', async () => {
  const view = mount({ canWrite: true });
  const { dom, doc, frame, details, click, frameDetails } = view;
  try {
    await settle();
    assert.equal(doc.documentElement.className, '');
    assert.equal(frame().getAttribute('sandbox'), '');
    assert.equal(frame().style.pointerEvents, '');
    assert.match(doc.querySelector('style')!.textContent!, /#mockup \{[^}]*pointer-events:\s*none/);
    assert.equal(details('included').open, false);
    assert.equal(details('billing').open, false);
    assert.equal(frame().style.height, '1500px');
    assert.equal(doc.getElementById('scaled')!.style.height, '1500px');
    const location = dom.window.location.href;

    click(details('included').querySelector('span'));
    assert.equal(details('included').open, true, 'a child of summary toggles its details');
    assert.equal(details('billing').open, false);
    assert.equal(frameDetails('included').open, true);
    assert.equal(frameDetails('billing').open, false);
    assert.equal(frame().style.height, '1900px');
    assert.equal(doc.getElementById('scaled')!.style.height, '1900px');
    assert.match(frame().getAttribute('srcdoc')!, /A longer answer that must become visible/);
    assert.match(frame().getAttribute('srcdoc')!, /script-src 'none'/);
    assert.match(frame().getAttribute('srcdoc')!, /form-action 'none'/);

    click(details('billing').querySelector('summary'));
    assert.equal(details('billing').open, true);
    assert.equal(frameDetails('included').open, true);
    assert.equal(frame().style.height, '2300px');

    click(details('included').querySelector('summary'));
    assert.equal(details('included').open, false);
    assert.equal(details('billing').open, true);
    assert.equal(frameDetails('included').open, false);
    assert.equal(frame().style.height, '1900px');

    const srcdoc = () => frame().getAttribute('srcdoc');
    const stable = srcdoc();
    click(details('included').querySelector('p'));
    click(view.copy()!.querySelector('a'));
    click(view.copy()!.querySelector('button'));
    click(details('billing').querySelector('summary'), { shiftKey: true });
    assert.equal(details('included').open, false);
    assert.equal(details('billing').open, true);
    assert.equal(srcdoc(), stable);
    assert.equal(dom.window.location.href, location);
    assert.equal(frame().getAttribute('src'), null);
    const priced = new JSDOM(srcdoc()!).window.document.querySelector('a');
    assert.equal(priced?.textContent, 'Pricing');
    assert.equal(priced?.hasAttribute('href'), false);
    assert.match(srcdoc()!, /Footer/);

    doc.getElementById('mobile')!.click();
    assert.equal(frame().style.width, '390px');
    assert.equal(frameDetails('billing').open, true);
    assert.equal(frameDetails('included').open, false);
    assert.equal(frame().style.height, '1900px');
    doc.getElementById('desktop')!.click();
    assert.equal(frame().style.width, '1440px');
    assert.equal(frameDetails('billing').open, true);

    const markers = doc.getElementById('markers')!;
    const planted = doc.createElement('span');
    planted.id = 'planted-marker';
    markers.append(planted);
    click(details('included').querySelector('summary'));
    assert.equal(doc.getElementById('planted-marker'), null, 'opening a disclosure re-renders markers');
    assert.equal(details('included').open, true);

    const marker = doc.createElement('button');
    marker.type = 'button';
    marker.className = 'marker';
    markers.append(marker);
    const openSrcdoc = srcdoc();
    marker.click();
    assert.equal(details('included').open, true);
    assert.equal(srcdoc(), openSrcdoc, 'marker clicks do not toggle the disclosure under them');

    doc.getElementById('pin-tool')!.click();
    assert.equal(doc.getElementById('hit-layer')!.hidden, false);
    click(details('billing').querySelector('summary'));
    assert.equal(details('billing').open, true, 'pin mode does not toggle disclosures');
    doc.getElementById('hit-layer')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, clientX: 120, clientY: 80 }));
    assert.match(doc.getElementById('composer')!.textContent!, /New pin/);
    assert.equal(details('billing').open, true);
    const escape = () => doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    escape();
    assert.equal(doc.getElementById('composer')!.hidden, true);
    assert.equal(doc.getElementById('pin-tool')!.getAttribute('aria-pressed'), 'true');
    escape();
    assert.equal(doc.getElementById('pin-tool')!.getAttribute('aria-pressed'), 'false');
    assert.equal(doc.getElementById('hit-layer')!.hidden, true);

    doc.getElementById('text-tool')!.click();
    assert.equal(doc.getElementById('measurement')!.getAttribute('aria-hidden'), 'false');
    const beforeHighlight = srcdoc();
    doc.getElementById('measurement')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, clientX: 40, clientY: 40 }));
    click(details('billing').querySelector('summary'));
    assert.equal(details('billing').open, true);
    assert.equal(srcdoc(), beforeHighlight, 'highlight mode does not toggle disclosures');
    escape();
    assert.equal(doc.getElementById('text-tool')!.getAttribute('aria-pressed'), 'false');
    assert.equal(doc.getElementById('measurement')!.getAttribute('aria-hidden'), 'true');

    doc.getElementById('png')!.click();
    click(details('included').querySelector('summary'));
    assert.equal(details('included').open, true, 'the PNG fallback does not toggle the hidden HTML tree');
    doc.getElementById('html')!.click();
    click(details('included').querySelector('summary'));
    assert.equal(details('included').open, false);
    assert.equal(frame().style.height, '1900px');

    assert.equal(frame().getAttribute('sandbox'), '');
    assert.equal(frame().getAttribute('referrerpolicy'), 'no-referrer');
    assert.doesNotMatch(doc.documentElement.outerHTML, /allow-scripts|allow-same-origin|allow-top-navigation/);
    assert.match(frame().getAttribute('srcdoc')!, /script-src 'none'/);
  } finally {
    dom.window.close();
  }
});

test('client browse mode toggles the same disclosures inside the light review shell', async () => {
  const { dom, doc, frame, details, click, frameDetails } = mount({ canWrite: true, client: true });
  try {
    await settle();
    assert.match(doc.documentElement.className, /client-light/);
    assert.equal(frame().getAttribute('sandbox'), '');
    click(details('included').querySelector('summary'));
    assert.equal(details('included').open, true);
    assert.equal(frameDetails('included').open, true);
    assert.equal(doc.getElementById('scaled')!.style.height, '1900px');
    doc.getElementById('mobile')!.click();
    assert.equal(frame().style.width, '390px');
    assert.equal(frameDetails('included').open, true);
    click(details('included').querySelector('span'));
    assert.equal(details('included').open, false);
    assert.equal(frame().style.height, '1500px');
    assert.match(frame().getAttribute('srcdoc')!, /form-action 'none'/);
    const priced = new JSDOM(frame().getAttribute('srcdoc')!).window.document.querySelector('a');
    assert.equal(priced?.textContent, 'Pricing');
    assert.equal(priced?.hasAttribute('href'), false);
  } finally {
    dom.window.close();
  }
});

test('a preview without review tools still toggles disclosures and does not follow links', async () => {
  const view = mount();
  const { dom, doc, frame, details, click, frameDetails } = view;
  try {
    await settle();
    assert.equal(doc.getElementById('pin-tool'), null);
    assert.equal(doc.getElementById('text-tool'), null);
    const location = dom.window.location.href;
    click(details('billing').querySelector('summary'));
    assert.equal(details('billing').open, true);
    assert.equal(frameDetails('billing').open, true);
    assert.equal(doc.getElementById('scaled')!.style.height, '1900px');
    click(view.copy()!.querySelector('a'));
    click(view.copy()!.querySelector('button'));
    assert.equal(details('billing').open, true);
    assert.equal(dom.window.location.href, location);
    assert.equal(frame().getAttribute('sandbox'), '');
    assert.match(doc.querySelector('style')!.textContent!, /#mockup \{[^}]*pointer-events:\s*none/);
  } finally {
    dom.window.close();
  }
});
