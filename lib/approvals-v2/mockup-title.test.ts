import assert from 'node:assert/strict';
import test from 'node:test';
import { flattenClaudeDesignBundle } from './claude-bundle';
import { mockupPageTitle, titleFromFilename } from './mockup';

test('page titles drop a trailing internal mockup label from filenames and title tags', () => {
  assert.equal(mockupPageTitle('North office hub mockup'), 'North office hub');
  assert.equal(mockupPageTitle('Payroll desk — design mockup'), 'Payroll desk');
  assert.equal(mockupPageTitle('Benefits hub MOCKUP'), 'Benefits hub');
  assert.equal(mockupPageTitle('Team page | design mockups'), 'Team page');
  assert.equal(mockupPageTitle('Homepage'), 'Homepage');
  assert.equal(mockupPageTitle('Design mockup'), 'Page');
  assert.equal(mockupPageTitle('Notes about a mockup launch'), 'Notes about a mockup launch');
  assert.equal(titleFromFilename('benefits-hub-mockup.html'), 'benefits hub');
  assert.equal(titleFromFilename('payroll_design_mockup.dc.html'), 'payroll');
  assert.equal(titleFromFilename('folder/weekly-update.html'), 'weekly update');

  const flat = flattenClaudeDesignBundle(new Map([
    ['Hub.dc.html', new TextEncoder().encode('<html><head><title>Benefits hub mockup</title></head><body><p>Keep</p></body></html>')],
  ]));
  assert.equal(flat.title, 'Benefits hub');
  assert.match(flat.html, /Keep/);
});
