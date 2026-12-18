import assert from 'node:assert/strict';
import test from 'node:test';
import { questionForPlaceholder, scanPlaceholderHtml } from './mockup-placeholders';

const page = `<!doctype html><html><head>
  <style>.card[data-theme="dark"]{content:"[HOURS]"}</style>
  <script>const token = "[RESPONSE TIME]";</script>
</head><body>
  <p>We are open [HOURS] on weekdays.</p>
  <p>Call back within [RESPONSE TIME] and again about [RESPONSE TIME].</p>
  <p>Plans run [CONFIRM: month-to-month after the trial].</p>
  <p>Retainers are [$X,XXX to $X,XXX per month] this year.</p>
  <img alt="Office [MAP]" src="data:image/gif;base64,xx">
  <code>[YEAR]</code>
  <p class="note">Founded in [YEAR]. Welcome to [BUSINESS NAME].</p>
  <p style="color:red">[click here] for the ordinary sentence.</p>
  <p>See item [12] and the class [data-theme].</p>
  <!-- [PHONE] -->
</body></html>`;

test('placeholder questions use plain language and skip code, css, and duplicates on a page', () => {
  assert.equal(questionForPlaceholder('[HOURS]'), 'What are your business hours?');
  assert.equal(questionForPlaceholder('[CONFIRM: month-to-month...]'), 'Please confirm: month-to-month...');
  assert.equal(questionForPlaceholder('[CUSTOM LABEL]'), 'What should we put for [CUSTOM LABEL]?');

  const found = scanPlaceholderHtml(page, 'page');
  assert.deepEqual(found.map(item => item.placeholder), [
    '[HOURS]',
    '[RESPONSE TIME]',
    '[CONFIRM: month-to-month after the trial]',
    '[$X,XXX to $X,XXX per month]',
    '[YEAR]',
    '[BUSINESS NAME]',
    '[MAP]',
  ]);
  assert.equal(found.filter(item => item.placeholder === '[RESPONSE TIME]').length, 1);
  assert.equal(found.every(item => item.mockupPageId === 'page'), true);
  assert.match(found[0].context, /open \[HOURS\] on weekdays/);
  assert.equal(found[0].prompt, 'What are your business hours?');
  assert.equal(found[2].prompt, 'Please confirm: month-to-month after the trial');
  assert.match(found[3].prompt, /What price should we show/);
  assert.match(found.find(item => item.placeholder === '[YEAR]')?.context ?? '', /Founded in \[YEAR\]/);
  assert.deepEqual(found.map(item => item.placeholder).filter(item => ['[click here]', '[12]', '[PHONE]', '[data-theme]'].includes(item)), []);
});

test('mixed-case notes and table cells become plain questions, and footnotes stay out', () => {
  assert.equal(
    questionForPlaceholder('[CONFIRM WITH THE TEAM: which offices take in-person meetings]'),
    'Which offices take in-person meetings?',
  );
  assert.equal(questionForPlaceholder('[CONFIRM WITH THE TEAM:]'), 'Please confirm this detail.');
  assert.doesNotMatch(
    questionForPlaceholder('[CONFIRM WITH THE TEAM: which offices take in-person meetings]'),
    /What should we put for/,
  );

  const html = `<table><tr><td>[Payroll runs, filings, employee pay questions]</td></tr></table>
    <p>[CONFIRM WITH THE TEAM: which offices take in-person meetings]</p>
    <p>See note [1] and source [12].</p>
    <p>[click here] and [data-theme]</p>
    <style>.card{content:"[HOURS]"}</style>`;
  const found = scanPlaceholderHtml(html, 'home');
  assert.deepEqual(found.map(item => item.placeholder), [
    '[Payroll runs, filings, employee pay questions]',
    '[CONFIRM WITH THE TEAM: which offices take in-person meetings]',
  ]);
  assert.equal(found[1].prompt, 'Which offices take in-person meetings?');
  assert.match(found[0].prompt, /What should we put for \[Payroll runs, filings, employee pay questions]\?/);
  assert.deepEqual(found.map(item => item.placeholder).filter(item => ['[1]', '[12]', '[click here]', '[data-theme]', '[HOURS]'].includes(item)), []);

  const detail = `which offices take in-person meetings ${'and weekend visits '.repeat(8)}`.trim();
  const long = scanPlaceholderHtml(`<p>[CONFIRM WITH THE TEAM: ${detail}]</p>`, 'home');
  assert.equal(long.length, 1);
  assert.ok(long[0].placeholder.length <= 162);
  assert.match(long[0].prompt, /^Which offices take in-person meetings/);
  assert.ok(long[0].prompt.endsWith('?'));
  assert.ok(long[0].prompt.length <= 500);
});

test('the same placeholder on two pages stays attached to each page', () => {
  const html = '<p>Hello [BUSINESS NAME]</p>';
  const first = scanPlaceholderHtml(html, 'page');
  const second = scanPlaceholderHtml(html, 'page-2');
  assert.deepEqual([first[0].mockupPageId, second[0].mockupPageId], ['page', 'page-2']);
  assert.equal(first[0].prompt, 'What is your business name?');
  assert.deepEqual(scanPlaceholderHtml(html, '../secret'), []);
  assert.deepEqual(scanPlaceholderHtml('<style>[HOURS]</style>', 'page'), []);
});
