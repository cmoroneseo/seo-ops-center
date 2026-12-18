import assert from 'node:assert/strict';
import { zipSync } from 'fflate';
import test from 'node:test';
import { flattenClaudeDesignBundle, flattenClaudeZip, normalizeZipPath } from './claude-bundle';
import { sanitizeMockup } from './mockup-sanitize';

const png = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
));

function page(extra = '') {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><title>Studio page</title>
<link rel="stylesheet" href="./vendor/google-fonts/fonts.css">
<script src="./support.js"></script>
</head><body>
<x-dc>
<helmet>
<link href="https://fonts.example.test/css" rel="stylesheet">
<style>
body{margin:0;background:var(--accent);color:var(--accent-deep)}
.hero{background-image:url("./assets/dot.png")}
</style>
</helmet>
<main style="--accent:{{accent}};--accent-deep:{{accentDeep}}">
<img src="./assets/dot.png" alt="Mark">
<p>Hello studio</p>
</main>
<script>
class Component extends DCLogic {
  renderVals() {
    return { accent: this.props.accent ?? '#3A9E3E', accentDeep: this.props.accentDeep ?? '#2A7A2E' };
  }
}
${extra}
</script>
</x-dc>
</body></html>`;
}

function files(source = page()) {
  return new Map<string, Uint8Array>([
    ['Studio.dc.html', new TextEncoder().encode(source)],
    ['assets/dot.png', png],
    ['vendor/google-fonts/fonts.css', new TextEncoder().encode("@font-face{font-family:'Sample';src:url(1.woff2) format('woff2');}")],
    ['vendor/google-fonts/1.woff2', Uint8Array.from([0, 1, 2, 3, 4])],
    ['support.js', new TextEncoder().encode('window.secret = true')],
    ['../outside.txt', new TextEncoder().encode('nope')],
  ]);
}

test('zip paths cannot escape the archive', () => {
  assert.equal(normalizeZipPath('a/../../b'), null);
  assert.equal(normalizeZipPath('./vendor/google-fonts/1.woff2'), 'vendor/google-fonts/1.woff2');
});

test('a Claude design export becomes one self-contained HTML page', () => {
  const flat = flattenClaudeDesignBundle(files());
  assert.equal(flat.title, 'Studio page');
  assert.doesNotMatch(flat.html, /<script|x-dc|helmet|\{\{accent|support\.js|fonts\.example|window\.secret/i);
  assert.match(flat.html, /#3A9E3E/);
  assert.match(flat.html, /#2A7A2E/);
  assert.match(flat.html, /data:image\/png;base64,/);
  assert.match(flat.html, /data:font\/woff2;base64,/);
  assert.match(flat.html, /Hello studio/);
  const clean = sanitizeMockup(flat.html);
  assert.match(clean.styles, /data:font\/woff2;base64,/);
  assert.match(clean.styles, /#3A9E3E|#2A7A2E|var\(--accent/);
  assert.match(clean.body, /data:image\/png;base64,/);
  assert.match(clean.body, /Hello studio/);
  assert.doesNotMatch(clean.body + clean.styles, /<script|https?:/i);
});

test('a zip round-trip matches the folder flatten and rejects a broken archive', () => {
  const folder = files();
  const zipped = zipSync(Object.fromEntries([...folder].filter(([path]) => !path.startsWith('.'))));
  assert.equal(flattenClaudeZip(zipped).html, flattenClaudeDesignBundle(folder).html);
  assert.throws(() => flattenClaudeZip(Uint8Array.from([1, 2, 3])), /could not be read/);
});

test('script blocks are removed even when the closing tag has trailing space', () => {
  const flat = flattenClaudeDesignBundle(new Map([
    ['Page.dc.html', new TextEncoder().encode('<html><body><p>Kept</p><script>alert(1)</script ></body></html>')],
  ]));
  assert.match(flat.html, /Kept/);
  assert.doesNotMatch(flat.html, /script|alert/i);
});

test('missing referenced files are dropped instead of left as relative URLs', () => {
  const flat = flattenClaudeDesignBundle(new Map([
    ['Only.dc.html', new TextEncoder().encode(page().replace('./assets/dot.png', './assets/missing.png'))],
  ]));
  const clean = sanitizeMockup(flat.html);
  assert.doesNotMatch(clean.body, /src="\.\/|missing\.png/);
});
