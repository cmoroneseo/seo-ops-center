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
  <p>Plans are [$XX per employee per month] after setup.</p>
  <p>Setup is [$X,XXX one time, or included] for the first office.</p>
  <p>We handle [Payroll runs, filings, employee pay questions] each month.</p>
  <p>Read [the guide](https://example.com/guide) and [1] more note.</p>
  <p>Open [See pricing] when you are ready.</p>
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
    '[$XX per employee per month]',
    '[$X,XXX one time, or included]',
    '[Payroll runs, filings, employee pay questions]',
    '[MAP]',
  ]);
  assert.equal(found.filter(item => item.placeholder === '[RESPONSE TIME]').length, 1);
  assert.equal(found.every(item => item.mockupPageId === 'page'), true);
  assert.match(found[0].context, /open \[HOURS\] on weekdays/);
  assert.equal(found[0].prompt, 'What are your business hours?');
  assert.equal(found[2].prompt, 'Please confirm: month-to-month after the trial');
  assert.match(found[3].prompt, /What price should we show/);
  assert.match(found.find(item => item.placeholder === '[YEAR]')?.context ?? '', /Founded in \[YEAR\]/);
  assert.deepEqual(found.map(item => item.placeholder).filter(item => [
    '[click here]', '[12]', '[PHONE]', '[data-theme]', '[the guide]', '[1]', '[See pricing]',
  ].includes(item)), []);
  assert.equal(found.find(item => item.placeholder === '[$XX per employee per month]')?.prompt, 'What price should we show for [$XX per employee per month]?');
  assert.match(found.find(item => item.placeholder === '[Payroll runs, filings, employee pay questions]')?.prompt ?? '', /What should we put for/);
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
