import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import type { createAdminClient } from '@/lib/supabase/admin';
import { createMockupViewer } from './mockup-viewer-route';
import { createMockupUpload } from './mockup-routes';
import { buildMockupSrcdoc, mockupSrcdocCsp, renderMockupViewer } from './mockup-viewer';
import { maxMockupBytes, type MockupPayload } from './mockup';
import { client, org, otherOrg, owner, task } from './test-database';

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
    if (table === 'approval_requests') return [{ id, organization_id: org, item_type: 'mockup', archived_at: null }];
    if (table === 'approval_items') return [{ id: itemId, request_id: id, organization_id: org, item_type: 'mockup', current_version_id: versionId }];
    if (table === 'approval_item_versions') return [{ id: versionId, item_id: itemId, request_id: id, organization_id: org, payload }];
    if (table === 'tasks') return [{ id: task, client_id: client, organization_id: org }];
    throw new Error(table);
  };
  const admin = {
    from(table: string) {
      let candidates = records(table);
      const query = {
        select: () => query,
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
        download: async (key: string) => {
          downloads.push(key);
          return { data: key.endsWith('.html') ? htmlAvailable ? new Blob([html], { type: 'text/html' }) : null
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
    deps: { agencyActor: async () => session, createAdminClient: () => admin }, signed, calls, stored, downloads,
    setRole: (value: string) => { role = value; },
    setSession: (value: string | null) => { session = value; },
    setBot: (value: boolean) => { bot = value; },
    setMemberships: (value: string[]) => { memberships = value; },
    setPayload: (value: MockupPayload) => { payload = value; },
    setHtmlAvailable: (value: boolean) => { htmlAvailable = value; },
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
  assert.match(document.querySelector('style')?.textContent ?? '', /color: red/);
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
  assert.doesNotMatch(csp, /unsafe-eval|script-src[^;]*unsafe-inline/);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const document = new JSDOM(await response.text()).window.document;
  const frame = document.querySelector('iframe');
  assert.equal(frame?.getAttribute('sandbox'), '');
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
