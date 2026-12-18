import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import type { createAdminClient } from '@/lib/supabase/admin';
import { createCommentAction, createStaffComment, createStaffCommentList } from './comment-routes';
import { createMockupViewer } from './mockup-viewer-route';
import { createMockupUpload } from './mockup-routes';
import { buildMockupSrcdoc, mockupSrcdocCsp, renderMockupViewer } from './mockup-viewer';
import { maxMockupBytes, mockupPayloadFromUploads, type MockupPayload } from './mockup';
import { client, member, org, otherOrg, owner, task } from './test-database';

const id = 'a6dfdebf-c2b1-4585-935f-8e58df301fb0';
const itemId = 'dc75ce96-1769-4ee5-a16e-bf1d4a5c32a6';
const versionId = 'fca1a44a-5e1b-43df-8868-6a98808962d2';
const base = `${org}/${id}`;
const htmlKey = `${base}/${itemId}.html`;
const pngKey = `${base}/${itemId}.png`;
const mobileKey = `${base}/${versionId}.png`;
const html = '<!doctype html><html lang="en"><head><style>p{color:red}</style></head><body><p>Design & copy</p></body></html>';
const url = 'https://agency.test';
const context = { params: Promise.resolve({ id }) };

function fakeAdmin() {
  let payload: MockupPayload = { htmlKey };
  let htmlAvailable = true;
  let pageHtml = html;
  let archivedAt: string | null = null;
  const comments: Record<string, unknown>[] = [];
  let role = 'member';
  let session: string | null = owner;
  let bot = false;
  let memberships = [org];
  const signed: string[] = [];
  const downloads: string[] = [];
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const stored = new Map([[htmlKey, { contentType: 'text/html', size: 1024 }]]);
  const records = (table: string): Record<string, unknown>[] => {
    if (table === 'organization_members') return memberships.map(organization_id => ({ organization_id, role, user_id: owner }));
    if (table === 'approval_bot_actors') return bot ? [{ user_id: owner }] : [];
    if (table === 'approval_requests') return [{ id, organization_id: org, item_type: 'mockup', archived_at: archivedAt }];
    if (table === 'approval_items') return [{ id: itemId, request_id: id, organization_id: org, item_type: 'mockup', current_version_id: versionId }];
    if (table === 'approval_item_versions') return [{ id: versionId, item_id: itemId, request_id: id, organization_id: org, payload }];
    if (table === 'approval_comments') return comments;
    if (table === 'users') return [{ id: owner, full_name: 'Staff reviewer' }];
    if (table === 'tasks') return [{ id: task, client_id: client, organization_id: org }];
    throw new Error(table);
  };
  const admin = {
    from(table: string) {
      let candidates = records(table);
      const query = {
        select: () => query,
        insert: (data: Record<string, unknown>) => {
          const row = { ...data, id: 'comment-' + (comments.length + 1) };
          comments.push(row);
          candidates = [row];
          return query;
        },
        single: async () => ({ data: candidates[0] }),
        order: () => query,
        range: async (from: number, to: number) => ({ data: candidates.slice(from, to + 1) }),
        eq: (column: string, value: unknown) => {
          candidates = candidates.filter(entry => entry[column] === value);
          if (table === 'organization_members') return Promise.resolve({ data: candidates });
          return query;
        },
        in: (column: string, values: unknown[]) => {
          candidates = candidates.filter(entry => values.includes(entry[column]));
          return query;
        },
        maybeSingle: async () => ({ data: candidates[0] ?? null }),
      };
      return query;
    },
    storage: { from(bucket: string) {
      assert.equal(bucket, 'design-mockups');
      return {
        createSignedUploadUrl: async (key: string, options: { upsert: boolean }) => {
          assert.equal(options.upsert, false);
          signed.push(key);
          return { data: { signedUrl: `${url}/upload` } };
        },
        info: async (key: string) => ({ data: stored.get(key) }),
        // Hosted Supabase Storage serves HTML downloads as text/plain.
        download: async (key: string) => {
          downloads.push(key);
          return { data: key.endsWith('.html') ? htmlAvailable ? new Blob([pageHtml], { type: 'text/plain' }) : null
            : new Blob(['png'], { type: 'image/png' }) };
        },
      };
    } },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return { data: { ok: true, requestId: id } };
    },
  } as unknown as ReturnType<typeof createAdminClient>;
  return {
    deps: { agencyActor: async () => session, createAdminClient: () => admin }, signed, calls, stored, downloads, comments,
    setRole: (value: string) => { role = value; },
    setSession: (value: string | null) => { session = value; },
    setBot: (value: boolean) => { bot = value; },
    setMemberships: (value: string[]) => { memberships = value; },
    setPayload: (value: MockupPayload) => { payload = value; },
    setArchived: (value: boolean) => { archivedAt = value ? '2026-11-30' : null; },
    setHtmlAvailable: (value: boolean) => { htmlAvailable = value; },
    setPageHtml: (value: string) => { pageHtml = value; },
  };
}

const fixture = { htmlKey: { name: 'design.html', mime: 'text/html', size: 1024 } };
const desktop = { name: 'desktop.png', mime: 'image/png', size: 556 };

test('reserve and complete an HTML-only mockup through the existing create RPC', async () => {
  const fake = fakeAdmin();
  const handler = createMockupUpload(fake.deps);
  const target = { clientId: client, taskId: task, title: 'Landing page' };
  const request = (body: object) => handler(new Request(url, { method: 'POST', body: JSON.stringify(body) }));
  const reserve = await request({ action: 'reserve', target, files: fixture });
  assert.equal(reserve.status, 200);
  const { uploads: [upload] } = await reserve.json();
  assert.equal(upload.slot, 'htmlKey');
  assert.equal(upload.signedUrl, `${url}/upload`);
  assert.match(upload.objectKey, new RegExp(`^${org}/[0-9a-f-]{36}/[0-9a-f-]{36}\\.html$`));
  fake.stored.set(upload.objectKey, { contentType: 'text/html', size: 1024 });
  const complete = { action: 'complete', target, payload: { htmlKey: upload.objectKey } };
  assert.deepEqual(await (await request(complete)).json(), { requestId: id });
  const [rpc] = fake.calls;
  assert.equal(rpc.name, 'create_approval_request');
  assert.equal(rpc.args.p_item_type, 'mockup');
  assert.equal(rpc.args.p_organization_id, org);
  assert.equal(rpc.args.p_task_id, task);
  assert.equal(rpc.args.p_client_id, client);
  assert.deepEqual(rpc.args.p_items, [{ position: 1, payload: { htmlKey: upload.objectKey } }]);
  await request(complete);
  assert.deepEqual(fake.calls[0], fake.calls[1]);
});

test('a saved mockup records visible placeholders without sending code or css', async () => {
  const fake = fakeAdmin();
  fake.setPageHtml('<style>.a[href]{content:"[HOURS]"}</style><p>Open [HOURS] on weekdays.</p><script>["[YEAR]"]</script>');
  const handler = createMockupUpload(fake.deps);
  const target = { clientId: client, taskId: task, title: 'Hours page' };
  const request = (body: object) => handler(new Request(url, { method: 'POST', body: JSON.stringify(body) }));
  const reserve = await request({ action: 'reserve', target, files: fixture });
  const { uploads: [upload] } = await reserve.json();
  fake.stored.set(upload.objectKey, { contentType: 'text/html', size: 1024 });
  assert.equal((await request({ action: 'complete', target, payload: { htmlKey: upload.objectKey } })).status, 200);
  const sync = fake.calls.find(call => call.name === 'sync_mockup_placeholders');
  assert.ok(sync);
  const findings = sync.args.p_findings as { placeholder: string; prompt: string; mockupPageId: string; context?: string }[];
  assert.deepEqual(findings.map(finding => finding.placeholder), ['[HOURS]']);
  assert.equal(findings[0].prompt, 'What are your business hours?');
  assert.equal(findings[0].mockupPageId, 'page');
  assert.match(String(findings[0].context ?? ''), /Open \[HOURS\]/);
});

test('several pages reserve together and the viewer opens the selected page', async () => {
  const fake = fakeAdmin();
  const handler = createMockupUpload(fake.deps);
  const target = { clientId: client, taskId: task, title: 'Three pages' };
  const request = (body: object) => handler(new Request(url, { method: 'POST', body: JSON.stringify(body) }));
  const reserved = await request({
    action: 'reserve', target,
    files: { pages: [
      { name: 'overview.html', mime: 'text/html', size: 100, title: 'Overview' },
      { name: 'details.html', mime: 'text/html', size: 120, title: 'Details' },
    ] },
  });
  assert.equal(reserved.status, 200);
  const { uploads } = await reserved.json();
  assert.equal(uploads.length, 2);
  assert.deepEqual(uploads.map((upload: { index: number }) => upload.index), [0, 1]);
  for (const upload of uploads) fake.stored.set(upload.objectKey, { contentType: 'text/html', size: 100 });
  const payload = mockupPayloadFromUploads(uploads.map((upload: { objectKey: string; title: string }) => ({
    htmlKey: upload.objectKey, title: upload.title,
  })));
  assert.equal((await request({ action: 'complete', target, payload })).status, 200);
  assert.equal(fake.calls[0].args.p_items[0].payload.pages[1].title, 'Details');
  assert.equal(fake.calls[0].args.p_items[0].payload.htmlKey, uploads[0].objectKey);

  fake.setPayload(payload);
  fake.downloads.length = 0;
  const viewer = await createMockupViewer(fake.deps)(new Request(`${url}?page=page-2`), context);
  assert.equal(viewer.status, 200);
  assert.deepEqual([...fake.downloads].sort(), [uploads[0].objectKey, uploads[1].objectKey].sort());
  const document = new JSDOM(await viewer.text()).window.document;
  assert.equal(document.querySelector('iframe')?.getAttribute('sandbox'), '');
});

test('mockup upload validates both signed reservations and stored files and rejects non-writers', async () => {
  const fake = fakeAdmin();
  const handler = createMockupUpload(fake.deps);
  const target = { requestId: id, itemId, expectedVersionId: versionId };
  const request = (body: object) => handler(new Request(url, { method: 'POST', body: JSON.stringify(body) }));
  const reserve = (files: object) => request({ action: 'reserve', target, files });
  const complete = (payload: object) => request({ action: 'complete', target, payload });

  for (const file of [
    { ...fixture.htmlKey, mime: 'application/octet-stream' },
    { ...fixture.htmlKey, name: 'wrong.png' },
    { ...fixture.htmlKey, size: maxMockupBytes + 1 },
    { ...fixture.htmlKey, size: 0 },
  ]) assert.equal((await reserve({ htmlKey: file })).status, 400);
  assert.equal((await reserve({ ...fixture, desktopPngKey: { ...desktop, mime: 'image/jpeg' } })).status, 400);
  assert.equal((await reserve({ ...fixture, desktopPngKey: { ...desktop, name: 'desktop.jpg' } })).status, 400);
  assert.equal((await reserve({ desktopPngKey: desktop })).status, 400);
  const valid = await reserve({ htmlKey: { ...fixture.htmlKey, size: maxMockupBytes }, desktopPngKey: desktop });
  assert.equal(valid.status, 200);
  const { uploads } = await valid.json();
  assert.equal(uploads[0].objectKey.split('/')[1], uploads[1].objectKey.split('/')[1]);
  assert.match(uploads[1].objectKey, /\.png$/);

  assert.equal((await complete({ htmlKey: htmlKey.replace(org, otherOrg) })).status, 400);
  assert.equal((await complete({ htmlKey: htmlKey.replace(itemId, versionId) })).status, 400);
  assert.equal((await complete({ htmlKey, desktopPngKey: pngKey })).status, 400);
  assert.equal((await complete({ htmlKey, docUrl: 'http://example.test' })).status, 400);
  fake.stored.set(pngKey, { contentType: 'image/jpeg', size: 12 });
  assert.equal((await complete({ htmlKey, desktopPngKey: pngKey })).status, 400);
  fake.stored.set(pngKey, { contentType: 'image/png', size: maxMockupBytes + 1 });
  assert.equal((await complete({ htmlKey, desktopPngKey: pngKey })).status, 400);
  fake.stored.set(pngKey, { contentType: 'image/png', size: 12 });
  assert.equal(fake.calls.length, 0);
  assert.equal((await complete({ htmlKey, desktopPngKey: pngKey })).status, 200);
  assert.equal(fake.calls[0].name, 'post_approval_version');
  assert.deepEqual(fake.calls[0].args.p_items, [{ itemId, expectedVersionId: versionId, payload: { htmlKey, desktopPngKey: pngKey } }]);

  fake.setRole('viewer');
  assert.equal((await reserve(fixture)).status, 403);
  fake.setRole('member');
  fake.setBot(true);
  assert.equal((await reserve(fixture)).status, 403);
  fake.setBot(false);
  fake.setMemberships([otherOrg]);
  assert.equal((await reserve(fixture)).status, 404);
  fake.setSession(null);
  assert.equal((await reserve(fixture)).status, 401);
});

test('srcdoc policy precedes uploaded markup and removes document navigation and resource hints', () => {
  const markup = buildMockupSrcdoc(`<!doctype html><HTML lang="en"><head>
    <meta http-equiv="refresh" content="0; url=https://example.test">
    <base href="https://example.test"><link rel="dns-prefetch" href="//example.test">
    <style>p { color: red; }</style></head>
    <body><a class="cta" href="https://example.test" ping="/ping">Mockup link</a>
    <svg><a xlink:href="https://example.test"><text>SVG link</text></a></svg>
    <img src="data:image/png;base64,AA"><script>window.shouldNotRun = true;</script></body></HTML>`);
  const document = new JSDOM(markup).window.document;
  assert.equal(document.doctype?.name, 'html');
  assert.equal(document.head.firstElementChild?.getAttribute('http-equiv'), 'Content-Security-Policy');
  assert.equal(document.head.firstElementChild?.getAttribute('content'), mockupSrcdocCsp);
  assert.equal(document.querySelectorAll('base, link, meta[http-equiv="refresh"], a[href], a[ping], a[xlink\\:href]').length, 0);
  assert.equal(document.querySelector('.cta')?.textContent, 'Mockup link');
  assert.match(document.querySelector('img')?.src ?? '', /^data:/);
  assert.match(Array.from(document.querySelectorAll('style'), style => style.textContent).join('\n'), /color: red/);
});

test('viewer route serves HTML-only previews in a tokenless sandbox with a nonce CSP', async () => {
  const fake = fakeAdmin();
  fake.setRole('viewer');
  const handler = createMockupViewer(fake.deps);
  const response = await handler(new Request(url), context);
  assert.equal(response.status, 200);
  const csp = response.headers.get('Content-Security-Policy') ?? '';
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
  assert.match(csp, /frame-src about:/);
  assert.match(csp, /(?:^|; )connect-src 'self'(?:;|$)/);
  assert.match(csp, /(?:^|; )font-src data:(?:;|$)/);
  assert.match(csp, /(?:^|; )object-src 'none'(?:;|$)/);
  assert.doesNotMatch(csp, /unsafe-eval|script-src[^;]*unsafe-inline/);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const document = new JSDOM(await response.text()).window.document;
  const frame = document.querySelector('iframe');
  assert.equal(frame?.getAttribute('sandbox'), '');
  assert.equal(document.querySelectorAll('iframe').length, 1);
  for (const path of ['./mockup-viewer.ts', './mockup-viewer-client.js', '../../components/approvals-v2/MockupReview.tsx']) {
    assert.doesNotMatch(readFileSync(new URL(path, import.meta.url), 'utf8'), /allow-(?:same-origin|scripts)/);
  }
  assert.equal(frame?.hasAttribute('src'), false);
  const srcdoc = frame?.getAttribute('srcdoc');
  assert.match(srcdoc ?? '', /Content-Security-Policy/);
  assert.equal(new JSDOM(srcdoc ?? '').window.document.querySelector('p')?.textContent, 'Design & copy');
  assert.equal(document.querySelectorAll('img, #png, #desktop-open, #mobile-open').length, 0);
  assert.ok(csp.includes(`script-src 'nonce-${document.querySelector('script')?.nonce}'`));
  assert.deepEqual(fake.downloads, [htmlKey]);

  fake.setMemberships([]);
  assert.equal((await handler(new Request(url), context)).status, 404);
  fake.setMemberships([otherOrg]);
  assert.equal((await handler(new Request(url), context)).status, 404);
  fake.setMemberships([org]);
  assert.equal((await handler(new Request(`${url}/?version=${itemId}`), context)).status, 404);
  fake.setPayload({ htmlKey: htmlKey.replace(org, otherOrg) });
  assert.equal((await handler(new Request(url), context)).status, 404);
  fake.setSession(null);
  assert.equal((await handler(new Request(url), context)).status, 401);
  assert.deepEqual(fake.downloads, [htmlKey]);
});

test('viewer provides protected screenshot tabs, links and an initial fallback when HTML is unavailable', async () => {
  const fake = fakeAdmin();
  fake.setPayload({ htmlKey, desktopPngKey: pngKey, mobilePngKey: mobileKey });
  const handler = createMockupViewer(fake.deps);
  const document = new JSDOM(await (await handler(new Request(url), context)).text()).window.document;
  assert.equal(document.querySelector('#desktop-png')?.hasAttribute('hidden'), true);
  assert.equal(document.querySelector('#mobile-png')?.hasAttribute('hidden'), true);
  assert.ok(document.querySelector('#png'));
  const pngPath = document.querySelector('#desktop-open')?.getAttribute('href');
  assert.match(pngPath ?? '', /asset=desktop$/);
  const png = await handler(new Request(url + pngPath), context);
  assert.equal(png.status, 200);
  assert.equal(png.headers.get('Content-Type'), 'image/png');
  assert.equal(png.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(fake.downloads, [htmlKey, pngKey]);
  fake.setHtmlAvailable(false);
  const fallback = new JSDOM(await (await handler(new Request(url), context)).text()).window.document;
  assert.equal(fallback.querySelector('iframe'), null);
  assert.equal(fallback.querySelector('#desktop-png')?.hasAttribute('hidden'), false);
  const mobileOnly = new JSDOM(renderMockupViewer({ html: null, mobilePng: '/png', nonce: 'test' })).window.document;
  assert.equal(mobileOnly.querySelector('#mobile')?.getAttribute('aria-pressed'), 'true');
  assert.equal(mobileOnly.querySelector('#mobile-png')?.hasAttribute('hidden'), false);
});

test('viewport controls scale HTML to fit and switch to a PNG only where one exists', () => {
  const { window } = new JSDOM(renderMockupViewer({ html, desktopPng: '/desktop.png', nonce: 'test' }), {
    runScripts: 'dangerously',
    beforeParse(window) {
      window.ResizeObserver = class { observe() {} } as unknown as typeof ResizeObserver;
      Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 300 });
      Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get: () => 540 });
    },
  });
  try {
    const document = window.document;
    const frame = document.querySelector('iframe')!;
    const desktop = document.querySelector<HTMLButtonElement>('#desktop')!;
    const mobile = document.querySelector<HTMLButtonElement>('#mobile')!;
    const png = document.querySelector<HTMLButtonElement>('#png')!;
    const scaled = document.querySelector<HTMLElement>('#scaled')!;
    assert.equal(frame.style.width, '1440px');
    assert.equal(frame.style.transform, `scale(${300 / 1440})`);
    png.click();
    assert.equal(scaled.hidden, true);
    assert.equal(document.querySelector('#desktop-png')?.hasAttribute('hidden'), false);
    mobile.click();
    assert.equal(scaled.hidden, false);
    assert.equal(png.hidden, true);
    assert.equal(frame.style.width, '390px');
    assert.equal(frame.style.transform, `scale(${300 / 390})`);
    assert.equal(mobile.getAttribute('aria-pressed'), 'true');
    desktop.click();
    assert.equal(frame.style.width, '1440px');
    assert.equal(png.hidden, false);
  } finally {
    window.close();
  }
});

test('staff comment endpoints validate scoped assets, persist exact anchor data, and keep general comments working', async () => {
  const fake = fakeAdmin();
  const insert = createStaffComment(fake.deps);
  const list = createStaffCommentList(fake.deps);
  const post = (anchor?: unknown) => insert(new Request(url, { method: 'POST', body: JSON.stringify({ versionId, body: 'Review note', anchor }) }), context);
  const read = () => list(new Request(url + '?version=' + versionId), context);

  assert.equal((await post()).status, 201);
  const pin = { kind: 'pin', viewport: 'desktop', xPct: 14.123456, yPct: 97, selector: '#intro' };
  assert.equal((await post(pin)).status, 201);
  assert.deepEqual(fake.downloads, []);
  assert.equal((await post({ ...pin, selector: '*:has(input)' })).status, 400);
  const highlight = { kind: 'highlight', start: 7, end: 8, quote: '&' };
  assert.equal((await post({ ...highlight, quote: 'X' })).status, 409);
  assert.equal((await post(highlight)).status, 201);
  const response = await read();
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const { comments } = await response.json();
  assert.deepEqual(comments.map((comment: { anchor_kind: string }) => comment.anchor_kind), ['page', 'pin', 'highlight']);
  assert.equal(comments[1].mockup_x_pct, 14.123456);
  assert.equal(comments[1].mockup_selector, '#intro');
  assert.equal(comments[2].quote, '&');
  assert.equal(comments[2].quote_prefix, 'Design ');
  assert.equal(comments[2].quote_suffix, ' copy');
  assert.deepEqual(fake.downloads, [htmlKey, htmlKey]);

  fake.setRole('viewer');
  assert.equal((await post(pin)).status, 404);
  assert.equal((await read()).status, 200);
  fake.setRole('member');
  fake.setArchived(true);
  assert.equal((await post(pin)).status, 409);
  assert.equal((await read()).status, 200);
  fake.setBot(true);
  assert.equal((await read()).status, 403);
  fake.setBot(false);
  fake.setMemberships([otherOrg]);
  assert.equal((await read()).status, 404);
  fake.setSession(null);
  assert.equal((await read()).status, 401);
});

test('viewer links pins to threads and keeps unmatched highlights in the side list', async () => {
  const entries = [
    { id: 'first', anchor_kind: 'pin', mockup_viewport: 'desktop', mockup_x_pct: 50, mockup_y_pct: 90, body: 'Check the bottom', author_name: 'Staff',
      created_at: '2026-11-14T17:00:00Z', parent_id: null, resolved_at: null },
    { id: 'second', anchor_kind: 'highlight', quote: 'Missing text', range_start: 0, range_end: 12, body: 'Fix text', author_name: 'Staff',
      created_at: '2026-11-14T17:01:00Z', parent_id: null, resolved_at: null },
  ];
  const writes: { action?: string; anchor?: unknown }[] = [];
  const dom = new JSDOM(renderMockupViewer({ html, nonce: 'test', review: { requestId: id, versionId, canWrite: true } }), {
    runScripts: 'dangerously',
    beforeParse(window) {
      Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 300 });
      Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get: () => 540 });
      Object.defineProperty(window.HTMLElement.prototype, 'scrollHeight', { get: () => 2000 });
      window.fetch = (async (_url: string, init?: RequestInit) => {
        if (!init?.body) return Response.json({ comments: entries });
        const input = JSON.parse(String(init.body));
        writes.push(input);
        if (input.action === 'resolve') entries[0].resolved_at = '2026-11-14T17:02:00Z';
        return Response.json({ ok: true });
      }) as typeof fetch;
    },
  });
  try {
    const get = <T extends HTMLElement = HTMLElement>(id: string) => dom.window.document.getElementById(id) as T;
    const settle = () => new Promise(resolve => setImmediate(resolve));
    await settle();
    assert.equal(get('mockup').style.height, '2000px');
    assert.match(get('thread-list').textContent!, /Orphaned/);
    const marker = () => get('markers').querySelector<HTMLButtonElement>('[data-thread="first"]');
    assert.equal(marker()?.textContent, '1');
    marker()?.click();
    assert.equal(get('thread-list').querySelector('[data-thread="first"]')?.getAttribute('aria-pressed'), 'true');
    assert.match(get('thread-detail').textContent!, /Check the bottom/);
    // A desktop pin seen from Mobile is labelled and one click brings it back.
    get('mobile').click();
    assert.equal(marker(), null);
    const card = () => get('thread-list').querySelector<HTMLButtonElement>('[data-thread="first"]');
    assert.match(card()!.textContent!, /Shown on Desktop only · click to view/);
    assert.match(get('thread-detail').textContent!, /shown on Desktop only/);
    get('thread-detail').querySelector<HTMLButtonElement>('[data-switch-viewport="desktop"]')?.click();
    assert.equal(get('desktop').getAttribute('aria-pressed'), 'true');
    assert.equal(dom.window.document.activeElement, marker());
    assert.doesNotMatch(card()!.textContent!, /only · click to view/);
    get('mobile').click();
    card()?.click();
    assert.equal(get('desktop').getAttribute('aria-pressed'), 'true');
    assert.equal(dom.window.document.activeElement, marker());

    // Resolving keeps the Open filter; the thread leaves the list in place.
    get('thread-detail').querySelector<HTMLButtonElement>('.actions button')?.click();
    await settle();
    assert.equal(writes[0]?.action, 'resolve');
    assert.equal(get<HTMLSelectElement>('status-filter').value, 'open');
    assert.equal(card(), null);
    assert.equal(get('thread-detail').hidden, true);
    assert.match(get('comment-status').textContent!, /resolved/i);
    const status = get<HTMLSelectElement>('status-filter');
    status.value = 'resolved';
    status.dispatchEvent(new dom.window.Event('change'));
    assert.ok(card());

    // Comment mode stays on after posting until Esc.
    get('pin-tool').click();
    assert.equal(get('hit-layer').hidden, false);
    get('hit-layer').dispatchEvent(new dom.window.MouseEvent('click', { clientX: 150, clientY: 250 }));
    assert.match(get('composer').textContent!, /New pin/);
    get<HTMLTextAreaElement>('comment-body').value = 'Check this exact location';
    get<HTMLFormElement>('composer').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await settle();
    assert.deepEqual(writes[1].anchor, { kind: 'pin', viewport: 'desktop', xPct: 50, yPct: 60, selector: null });
    assert.equal(get('pin-tool').getAttribute('aria-pressed'), 'true');
    assert.equal(get('hit-layer').hidden, false);
    get('hit-layer').dispatchEvent(new dom.window.MouseEvent('click', { clientX: 100, clientY: 100 }));
    assert.match(get('composer').textContent!, /New pin/);
    const escape = () => dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    escape();
    assert.equal(get('composer').hidden, true);
    assert.equal(get('pin-tool').getAttribute('aria-pressed'), 'true');
    escape();
    assert.equal(get('pin-tool').getAttribute('aria-pressed'), 'false');
    assert.equal(get('hit-layer').hidden, true);
  } finally {
    dom.window.close();
  }
});

test('viewer composes highlights from closed-shadow text selection and paints their range', async () => {
  let copy: ShadowRoot | undefined;
  let selection: Range | undefined;
  const writes: Record<string, unknown>[] = [];
  const comments: Record<string, unknown>[] = [];
  const dom = new JSDOM(renderMockupViewer({
    html: '<p>Before <em>😀 and text</em> after</p>', nonce: 'test',
    review: { requestId: id, versionId, canWrite: true },
  }), {
    runScripts: 'dangerously',
    beforeParse(window) {
      const attach = window.HTMLElement.prototype.attachShadow;
      window.HTMLElement.prototype.attachShadow = function (options: ShadowRootInit) {
        assert.equal(options.mode, 'closed');
        copy = attach.call(this, options);
        Object.defineProperty(copy, 'getSelection', {
          value: () => ({ getComposedRanges: () => selection ? [selection] : [], removeAllRanges: () => { selection = undefined; } }),
        });
        return copy;
      };
      window.Range.prototype.getClientRects = () => [{ left: 30, top: 35, right: 120, bottom: 58 }] as unknown as DOMRectList;
      window.HTMLElement.prototype.getBoundingClientRect = () => ({
        left: 0, top: 0, right: 300, bottom: 540,
      }) as DOMRect;
      Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 300 });
      Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get: () => 540 });
      window.fetch = (async (_url: string, init?: RequestInit) => {
        if (!init?.body) return Response.json({ comments });
        const input = JSON.parse(String(init.body));
        writes.push(input);
        comments.push({ id: 'selected', author_name: 'Reviewer', created_at: '2026-11-14T17:00:00Z',
          anchor_kind: 'highlight', quote: input.anchor.quote, body: input.body, resolved_at: null, parent_id: null,
          range_start: input.anchor.start, range_end: input.anchor.end });
        return Response.json({ ok: true, id: 'selected' });
      }) as typeof fetch;
    },
  });
  try {
    const doc = dom.window.document;
    const button = (name: string) => doc.querySelector<HTMLButtonElement>('#' + name)!;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(doc.getElementById('measurement')?.shadowRoot, null);
    button('text-tool').click();
    assert.equal(doc.getElementById('measurement')?.getAttribute('aria-hidden'), 'false');
    const node = copy?.querySelector('em')?.firstChild;
    assert.ok(node);
    selection = doc.createRange();
    selection.setStart(node, 0);
    selection.setEnd(node, 6);
    doc.dispatchEvent(new dom.window.Event('selectionchange'));
    assert.equal(button('text-done').disabled, false);
    button('text-done').click();
    assert.equal(doc.getElementById('measurement')?.getAttribute('aria-hidden'), 'false');
    assert.equal(doc.getElementById('composer-quote')?.textContent, '😀 and');
    doc.querySelector<HTMLTextAreaElement>('#comment-body')!.value = 'Change this text';
    doc.getElementById('composer')?.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(writes[0].anchor, { kind: 'highlight', start: 7, end: 12, quote: '😀 and' });
    assert.equal(doc.querySelector('#markers .highlight-fragment')?.getAttribute('aria-label'), 'Highlight 1 by Reviewer');
    assert.equal(doc.querySelector('#thread-list button[data-thread="selected"]')?.getAttribute('aria-pressed'), 'true');
    // Highlight text stays on for the next selection until Esc.
    assert.equal(button('text-tool').getAttribute('aria-pressed'), 'true');
    assert.equal(button('text-done').hidden, false);
    assert.equal(button('text-done').disabled, true);
    assert.equal(doc.getElementById('measurement')?.getAttribute('aria-hidden'), 'false');
    assert.equal(doc.getElementById('markers')?.hidden, false);
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    assert.equal(button('text-tool').getAttribute('aria-pressed'), 'false');
    assert.equal(doc.getElementById('measurement')?.getAttribute('aria-hidden'), 'true');
  } finally {
    dom.window.close();
  }
});

test('HTML downloads are accepted when hosted Storage rewrites them to text/plain', async () => {
  const { validMockupHtmlDownload } = await import('./mockup');
  const blob = (type: string, size = 10) => ({ type, size });
  assert.equal(validMockupHtmlDownload(blob('text/plain')), true);
  assert.equal(validMockupHtmlDownload(blob('text/plain; charset=utf-8')), true);
  assert.equal(validMockupHtmlDownload(blob('text/html')), true);
  assert.equal(validMockupHtmlDownload(blob('image/png')), false);
  assert.equal(validMockupHtmlDownload(blob('application/octet-stream')), false);
  assert.equal(validMockupHtmlDownload(blob('text/plain', 0)), false);
  assert.equal(validMockupHtmlDownload(blob('text/plain', maxMockupBytes + 1)), false);
  assert.equal(validMockupHtmlDownload(null), false);

  const fake = fakeAdmin();
  fake.setRole('owner');
  const response = await createMockupViewer(fake.deps)(new Request(url), context);
  const document = new JSDOM(await response.text()).window.document;
  assert.equal(document.querySelector('iframe')?.getAttribute('sandbox'), '');
  assert.equal(document.querySelector('#pin-tool')?.textContent?.trim().startsWith('Comment'), true);
  assert.ok(document.querySelector('#text-tool'));
  assert.equal(document.querySelector('#desktop-png, #mobile-png'), null);
});

test('authors delete only their own mockup comments and replies; the thread list hides deleted comments', async () => {
  const fake = fakeAdmin();
  const uuidFor = (n: number) => `0000000${n}-0000-4000-8000-00000000000${n}`;
  const base = { request_id: id, organization_id: org, item_id: itemId, version_id: versionId, anchor_kind: 'page', author_kind: 'staff',
    author_name: 'Staff', resolved_at: null, deleted_at: null, created_at: '2026-11-30T20:00:00Z' };
  const [mine, theirs, clientRow, myReply, deletedRoot, liveReply] = [1, 2, 3, 4, 5, 6].map(uuidFor);
  fake.comments.push(
    { ...base, id: mine, parent_id: null, author_user_id: owner, body: 'Mine' },
    { ...base, id: theirs, parent_id: null, author_user_id: member, body: 'Theirs' },
    { ...base, id: clientRow, parent_id: null, author_kind: 'client', author_user_id: owner, body: 'Client' },
    { ...base, id: myReply, parent_id: theirs, author_user_id: owner, body: 'My reply' },
    { ...base, id: deletedRoot, parent_id: null, author_user_id: owner, body: 'Secret', deleted_at: '2026-11-30T20:05:00Z' },
    { ...base, id: liveReply, parent_id: deletedRoot, author_user_id: member, body: 'Still here' },
  );
  const action = createCommentAction(fake.deps);
  const run = (commentId: string, body: unknown) => action(new Request(url, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id, commentId }) });
  const deletes = () => fake.calls.filter(call => call.name === 'delete_approval_comment');

  assert.equal((await run(theirs, { action: 'delete' })).status, 403);
  assert.equal((await run(clientRow, { action: 'delete' })).status, 403);
  assert.equal(deletes().length, 0);
  assert.equal((await run(mine, { action: 'delete' })).status, 200);
  assert.equal((await run(myReply, { action: 'delete' })).status, 200, 'own replies on mockups can be deleted');
  assert.deepEqual(deletes().map(call => [call.args.p_actor, call.args.p_comment_id]), [[owner, mine], [owner, myReply]]);
  assert.equal((await run(deletedRoot, { action: 'resolve' })).status, 404);
  fake.setRole('viewer');
  assert.equal((await run(mine, { action: 'delete' })).status, 403);
  fake.setRole('member');
  fake.setArchived(true);
  assert.equal((await run(mine, { action: 'delete' })).status, 409);
  fake.setArchived(false);
  fake.setBot(true);
  assert.equal((await run(mine, { action: 'delete' })).status, 403);
  fake.setBot(false);
  assert.equal(deletes().length, 2);

  // The row for "mine" is now deleted with no replies: gone. The deleted root
  // with a live reply becomes a content-free placeholder. Client comments stay visible.
  fake.comments[0].deleted_at = '2026-11-30T20:06:00Z';
  const listed = (await (await createStaffCommentList(fake.deps)(new Request(url + '?version=' + versionId), context)).json()).comments;
  assert.deepEqual(listed.map((c: { id: string; mine: boolean; deleted: boolean }) => [c.id, c.mine, c.deleted]),
    [[theirs, false, false], [clientRow, false, false], [myReply, true, false], [deletedRoot, false, true], [liveReply, false, false]]);
  assert.doesNotMatch(JSON.stringify(listed), /Secret|"Mine"|deleted_at|author_user_id/);
});

test('viewer shows Delete only on my comments, confirms first, and renders deleted threads as placeholders', async () => {
  let entries: Record<string, unknown>[] = [
    { id: 'mine', anchor_kind: 'pin', mockup_viewport: 'desktop', mockup_x_pct: 50, mockup_y_pct: 50, body: 'My pin', author_name: 'Me',
      created_at: '2026-11-30T20:00:00Z', parent_id: null, resolved_at: null, mine: true, deleted: false },
    { id: 'theirs', anchor_kind: 'pin', mockup_viewport: 'desktop', mockup_x_pct: 20, mockup_y_pct: 20, body: 'Their pin', author_name: 'Other',
      created_at: '2026-11-30T20:01:00Z', parent_id: null, resolved_at: null, mine: false, deleted: false },
    { id: 'gone', anchor_kind: 'pin', mockup_viewport: 'desktop', mockup_x_pct: 70, mockup_y_pct: 70, body: '', author_name: 'Me',
      created_at: '2026-11-30T20:02:00Z', parent_id: null, resolved_at: null, mine: false, deleted: true },
    { id: 'their-reply', anchor_kind: 'page', body: 'Their reply', author_name: 'Other', created_at: '2026-11-30T20:03:00Z',
      parent_id: 'gone', resolved_at: null, mine: false, deleted: false },
    { id: 'my-reply', anchor_kind: 'page', body: 'My reply', author_name: 'Me', created_at: '2026-11-30T20:04:00Z',
      parent_id: 'gone', resolved_at: null, mine: true, deleted: false },
  ];
  const writes: { url: string; action?: string }[] = [];
  const dom = new JSDOM(renderMockupViewer({ html, nonce: 'test', review: { requestId: id, versionId, canWrite: true } }), {
    runScripts: 'dangerously',
    beforeParse(window) {
      Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 300 });
      Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get: () => 540 });
      Object.defineProperty(window.HTMLElement.prototype, 'scrollHeight', { get: () => 2000 });
      window.fetch = (async (target: string, init?: RequestInit) => {
        if (!init?.body) return Response.json({ comments: entries });
        const input = JSON.parse(String(init.body));
        writes.push({ url: target, action: input.action });
        const removed = target.split('/').pop();
        entries = entries.filter(entry => entry.id !== removed);
        return Response.json({ ok: true });
      }) as typeof fetch;
    },
  });
  try {
    const get = <T extends HTMLElement = HTMLElement>(key: string) => dom.window.document.getElementById(key) as T;
    const settle = () => new Promise(resolve => setImmediate(resolve));
    await settle();
    const detail = () => get('thread-detail');
    const marker = (key: string) => get('markers').querySelector<HTMLButtonElement>(`[data-thread="${key}"]`);
    const card = (key: string) => get('thread-list').querySelector<HTMLButtonElement>(`[data-thread="${key}"]`);
    assert.equal(get('comment-count').textContent, '2');
    assert.ok(marker('mine') && marker('theirs'));
    assert.equal(marker('gone'), null, 'deleted threads have no marker');
    assert.match(card('gone')!.textContent!, /Comment deleted/);

    marker('theirs')!.click();
    assert.equal(detail().querySelector('[data-delete]'), null, 'no Delete on other people\'s comments');

    card('gone')!.click();
    assert.match(detail().textContent!, /Comment deleted/);
    assert.equal(detail().querySelector('textarea'), null, 'no replies to a deleted thread');
    assert.doesNotMatch(detail().querySelector('.actions')!.textContent!, /Resolve/);
    assert.equal(detail().querySelector('[data-delete="their-reply"]'), null);
    assert.ok(detail().querySelector('[data-delete="my-reply"]'));

    marker('mine')!.click();
    detail().querySelector<HTMLButtonElement>('[data-delete="mine"]')!.click();
    assert.match(detail().textContent!, /Delete this comment\? It will be hidden for everyone\./);
    assert.equal(dom.window.document.activeElement, detail().querySelector('[data-confirm-delete="mine"]'));
    [...detail().querySelectorAll<HTMLButtonElement>('.confirm-delete button')].find(b => b.textContent === 'Cancel')!.click();
    assert.equal(writes.length, 0, 'cancel sends nothing');
    assert.ok(detail().querySelector('[data-delete="mine"]'));
    detail().querySelector<HTMLButtonElement>('[data-delete="mine"]')!.click();
    detail().querySelector<HTMLButtonElement>('[data-confirm-delete="mine"]')!.click();
    await settle();
    assert.deepEqual(writes, [{ url: `/api/approval-requests/${id}/comments/mine`, action: 'delete' }]);
    assert.equal(card('mine'), null);
    assert.equal(marker('mine'), null);
    assert.equal(get('comment-count').textContent, '1');
    assert.match(get('comment-status').textContent!, /Comment deleted\./);

    card('gone')!.click();
    detail().querySelector<HTMLButtonElement>('[data-delete="my-reply"]')!.click();
    assert.match(detail().textContent!, /Delete this reply\?/);
    detail().querySelector<HTMLButtonElement>('[data-confirm-delete="my-reply"]')!.click();
    await settle();
    assert.equal(writes[1].action, 'delete');
    assert.match(writes[1].url, /\/comments\/my-reply$/);
    assert.doesNotMatch(detail().textContent!, /My reply/);
    assert.match(get('comment-status').textContent!, /Reply deleted\./);
  } finally {
    dom.window.close();
  }
});
