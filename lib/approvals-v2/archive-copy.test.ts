import assert from 'node:assert/strict';
import test from 'node:test';
import { approvalLinkIsLive, archiveApprovalCopy } from './archive-copy';

test('archiving explains when the client link will stop working', () => {
  assert.match(archiveApprovalCopy(true), /client link will stop working/);
  assert.match(archiveApprovalCopy(true), /restore it later/);
  assert.match(archiveApprovalCopy(false), /leaves the active list/);
  assert.equal(archiveApprovalCopy(false).includes('client link'), false);
  assert.equal(approvalLinkIsLive('active'), true);
  assert.equal(approvalLinkIsLive('expiring'), true);
  assert.equal(approvalLinkIsLive('revoked'), false);
  assert.equal(approvalLinkIsLive('expired'), false);
  assert.equal(approvalLinkIsLive(null), false);
});
