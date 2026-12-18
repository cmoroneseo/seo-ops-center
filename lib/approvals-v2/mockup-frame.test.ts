import assert from 'node:assert/strict';
import test from 'node:test';
import { planMockupFrames, retainFrameCache } from './mockup-frame';

const pages = ['page', 'page-2', 'page-3', 'page-4', 'page-5'];

test('only the open page and its neighbors stay mounted', () => {
  assert.deepEqual(planMockupFrames(pages, 'page'), { active: 'page', mount: ['page', 'page-2'] });
  assert.deepEqual(planMockupFrames(pages, 'page-3'), { active: 'page-3', mount: ['page-2', 'page-3', 'page-4'] });
  assert.deepEqual(planMockupFrames(pages, 'page-5'), { active: 'page-5', mount: ['page-4', 'page-5'] });
  assert.deepEqual(planMockupFrames(pages, 'missing'), { active: 'page', mount: ['page', 'page-2'] });
  assert.deepEqual(planMockupFrames(['page'], 'page'), { active: 'page', mount: ['page'] });
});

test('a page jump drops cached frames that are no longer adjacent', () => {
  const warmed = { page: true, 'page-2': true, 'page-3': true };
  assert.deepEqual(retainFrameCache(warmed, planMockupFrames(pages, 'page-5').mount), {});
  assert.deepEqual(retainFrameCache(warmed, planMockupFrames(pages, 'page-2').mount), { page: true, 'page-2': true, 'page-3': true });
  const afterJump = retainFrameCache({ ...warmed, 'page-5': true }, planMockupFrames(pages, 'page').mount);
  assert.deepEqual(afterJump, { page: true, 'page-2': true });
  assert.equal('page-5' in afterJump, false);
});
