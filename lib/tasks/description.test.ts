import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { taskDescriptionText, taskDescriptionChanged } from './description';

test('imported paragraphs and entities become readable without rewriting untouched records', () => {
    const original = '<p dir="auto">Draft an SEO roadmap &amp; send it.</p><p>Due tomorrow.</p>';
    const displayed = 'Draft an SEO roadmap & send it.\n\nDue tomorrow.';
    assert.equal(taskDescriptionText(original), displayed);
    assert.equal(taskDescriptionChanged(original, displayed), false);
    assert.equal(taskDescriptionChanged(original, ' Draft   an SEO roadmap & send it.  \r\n\r\n\r\nDue tomorrow. '), false);
    assert.equal(taskDescriptionChanged(original, 'Updated roadmap'), true);
});
test('plain descriptions preserve formatting and angle brackets', () => {
    assert.equal(taskDescriptionText('Keep  two spaces\nBudget <3 hours'), 'Keep  two spaces\nBudget <3 hours');
    assert.equal(taskDescriptionText(null), '');
});
test('imported links retain destinations and executable content is excluded', () => {
    assert.equal(taskDescriptionText('<p>Read <a href="https://example.com/brief">brief</a></p><script>alert(1)</script><iframe>hidden</iframe>'), 'Read brief (https://example.com/brief)');
    assert.equal(taskDescriptionText('<a href="javascript:alert(1)">brief</a>'), 'brief');
});

test('URL labels render once while distinct link labels retain the destination', () => {
    fc.assert(fc.property(fc.webUrl({ withQueryParameters: true, withFragments: true }), url => {
        const escaped = url.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
        for (const attributes of ['', ' class="autolinked" data-behavior="truncate"']) {
            for (const [before, after] of [['', ''], ['See ', ' for details.']]) {
                const text = taskDescriptionText(`${before}<a href="${escaped}"${attributes}>${escaped}</a>${after}`);
                assert.equal(text.split(url).length - 1, 1);
                assert.equal(text, `${before}${url}${after}`);
                assert.equal(taskDescriptionText(text), text);
            }
        }
        assert.equal(taskDescriptionText(`<a href="${escaped}">Docs</a>`), `Docs (${url})`);
    }));
});

test('equivalent and truncated URL labels render the full destination', () => {
    const url = 'https://example.test/docs/getting-started/';
    for (const label of [
        `  ${url}  `, `Visit ${url} for details`, 'http://example.test/docs/getting-started',
        'example.test/docs/getting-started', 'https://example.test/docs/getting…',
        'https://example.test/docs/getting...', 'example.test/docs/getting',
    ]) {
        assert.equal(taskDescriptionText(`<a href="${url}" data-behavior="truncate">${label}</a>`), url);
    }
    assert.equal(taskDescriptionText(`<a href="${url}">example</a>`), `example (${url})`);
});

test('source whitespace between list items does not create blank lines', () => {
    const list = '<ul>\n<li>A</li>\n  <li>B</li>\r\n<li>C</li>\n</ul>';
    assert.equal(taskDescriptionText(list), '- A\n- B\n- C');
    assert.equal(taskDescriptionText(`<p>Steps</p>\n${list}`), 'Steps\n\n- A\n- B\n- C');
});

test('mention attachments prefer a short name and stay inline', () => {
    const mention = `<bc-attachment sgid="sample-id" content-type="application/vnd.basecamp.mention"
        content='<bc-mention>\n<span><img alt="River Stone">River</span></bc-mention>'>
        <figure>\n<img alt="River Stone" src="/avatar.png">\n<figcaption>River</figcaption>\n</figure>
        </bc-attachment>`;
    assert.equal(taskDescriptionText(`<p>Ask ${mention} to review.</p>`), 'Ask @River to review.');
    assert.equal(taskDescriptionText(`<p>Ask ${mention.replace('<figcaption>River</figcaption>', '')} to review.</p>`),
        'Ask @River to review.');
});

test('a detached copy of a mention figure does not repeat the name', () => {
    const avatar = '<figure><img src="/avatar.png"><figcaption>River</figcaption></figure>';
    const mention = `<bc-attachment content-type="application/vnd.basecamp.mention">${avatar}</bc-attachment>`;
    assert.equal(taskDescriptionText(`<p>${mention}</p>\n${avatar} Please review.`), '@River\nPlease review.');
    assert.equal(taskDescriptionText(`<p>${mention}</p>${avatar.replace('/avatar.png', '/portrait.png')}`), '@River\nRiver');
});

test('Basecamp attachments and mentions become readable without exposing signed IDs', () => {
    const original = '<div>Draft &amp; review<br>With <bc-attachment sgid="test-id" content-type="application/vnd.basecamp.mention" caption="Name"></bc-attachment></div>'
        + '<ul><li>First</li><li>Second</li></ul>'
        + '<figure><bc-attachment sgid="test-id" filename="brief.pdf"></bc-attachment><figcaption>Project brief</figcaption></figure>'
        + '<bc-attachment sgid="test-id" content-type="image/png" />'
        + '<figure class="mention"><a href="https://example.test/people/1">Other Name</a></figure>'
        + '<bc-attachment sgid="test-id"></bc-attachment>';
    const text = taskDescriptionText(original);
    assert.doesNotMatch(text, /sgid=|bc-attachment/i);
    assert.match(text, /Draft & review\nWith @Name/);
    assert.match(text, /- First\n- Second/);
    assert.match(text, /\[attachment: Project brief\]/);
    assert.match(text, /\[attachment: image\/png\]/);
    assert.match(text, /@Other Name/);
    assert.ok(text.endsWith('[attachment]'));
    assert.equal(taskDescriptionText(text), text);
});
