import assert from 'node:assert/strict';
import test from 'node:test';
import { mockupPayloadFromUploads, type MockupPayload } from './mockup';
import {
  appendMockupPage, explicitMockupPageTitle, mockupPageComments, removeMockupPage, reorderMockupPages, retitleMockupPage,
  type MockupVersionRef,
} from './mockup-pages';

const folder = '11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const keys = [0, 1, 2].map(index => `${folder}/0000000${index}-0000-4000-8000-00000000000${index}.html`);
const payload = mockupPayloadFromUploads(keys.slice(0, 2).map((htmlKey, index) => ({ htmlKey, title: index === 0 ? 'San Diego HR hub' : 'Benefits' })));

function version(id: string, versionNo: number, body: MockupPayload): MockupVersionRef {
  return { id, versionNo, payload: body };
}

test('renaming and reordering keep page ids and the file each comment points at', () => {
  assert.equal(explicitMockupPageTitle('  San Diego HR Hub  '), 'San Diego HR Hub');
  assert.equal(explicitMockupPageTitle('   '), null);
  const renamed = retitleMockupPage(payload, 'page', 'San Diego HR Hub');
  assert.deepEqual(renamed?.pages?.map(page => [page.id, page.title, page.htmlKey]), [
    ['page', 'San Diego HR Hub', keys[0]],
    ['page-2', 'Benefits', keys[1]],
  ]);
  const reversed = reorderMockupPages(renamed!, ['page-2', 'page']);
  assert.equal(reversed?.htmlKey, keys[1]);
  assert.deepEqual(reversed?.pages?.map(page => page.id), ['page-2', 'page']);
  const comment = { id: 'note', parent_id: null, version_id: 'v1', mockup_page_id: 'page-2' };
  const reply = { id: 'reply', parent_id: 'note', version_id: 'v1', mockup_page_id: null };
  const selected = version('v2', 2, reversed!);
  const linked = mockupPageComments([comment, reply], [version('v1', 1, payload), selected], selected, 'page-2');
  assert.deepEqual(linked.map(row => row.id), ['note', 'reply']);
  const replaced = retitleMockupPage(payload, 'page-2', 'Benefits');
  const movedFile = { ...replaced!, pages: replaced!.pages!.map(page => page.id === 'page-2' ? { ...page, htmlKey: keys[2] } : page) };
  assert.deepEqual(mockupPageComments([comment], [version('v1', 1, payload), version('v2', 2, movedFile)], version('v2', 2, movedFile), 'page-2'), []);
});

test('a single page can gain a title, and its notes follow the same file', () => {
  const single: MockupPayload = { htmlKey: keys[0] };
  const titled = retitleMockupPage(single, 'page', 'Overview');
  assert.deepEqual(titled?.pages, [{ id: 'page', title: 'Overview', htmlKey: keys[0] }]);
  const note = { id: 'note', parent_id: null, version_id: 'v1', mockup_page_id: null };
  const selected = version('v2', 2, titled!);
  assert.deepEqual(mockupPageComments([note], [version('v1', 1, single), selected], selected, 'page').map(row => row.id), ['note']);
  assert.equal(removeMockupPage(titled!, 'page'), null);
});

test('append keeps existing pages and remove cannot take the last one', () => {
  const added = appendMockupPage(payload, { title: 'Contact', htmlKey: keys[2] });
  assert.deepEqual(added?.pages?.map(page => [page.id, page.title]), [
    ['page', 'San Diego HR hub'], ['page-2', 'Benefits'], ['page-3', 'Contact'],
  ]);
  assert.equal(added?.htmlKey, keys[0]);
  assert.equal(appendMockupPage(payload, { title: 'Elsewhere', htmlKey: keys[2].replace(folder.split('/')[1], 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') }), null);
  const removed = removeMockupPage(added!, 'page-2');
  assert.deepEqual(removed?.pages?.map(page => page.id), ['page', 'page-3']);
  assert.equal(removeMockupPage({ htmlKey: keys[0] }, 'page'), null);
  let full = payload;
  for (let index = 2; index < 8; index += 1) {
    full = appendMockupPage(full, { title: `Page ${index + 1}`, htmlKey: `${folder}/0000000${index}-0000-4000-8000-00000000000${index}.html` })!;
  }
  assert.equal(full.pages?.length, 8);
  assert.equal(appendMockupPage(full, { title: 'Too many', htmlKey: `${folder}/99999999-9999-4999-8999-999999999999.html` }), null);
});
