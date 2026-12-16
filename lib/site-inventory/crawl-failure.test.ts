import assert from 'node:assert/strict';
import test from 'node:test';
import { crawlFailureCopy } from '../../components/approved/TechnicalAudit.tsx';

const cases: Array<[string, RegExp]> = [
    ['Unable to verify robots.txt safely', /couldn't read the website's robots\.txt file/],
    ['robots.txt returned a server error', /couldn't read the website's robots\.txt file/],
    ['Request timed out', /took too long to respond/],
    ['Response exceeded the configured size limit', /too large to read/],
    ['Sitemap returned HTTP 500', /sitemap could not be read/],
    ['Some sitemap files could not be read, so this crawl may have missed pages.', /may have missed pages/],
    ['Host did not resolve exclusively to public addresses', /address could not be confirmed/],
    ['Connected remote address did not match the vetted public address', /address could not be confirmed/],
    ['Redirect limit exceeded', /too many redirects/],
    ['Redirect left the configured site scope', /too many redirects/],
    ['URL is outside the configured site scope', /left this website/],
    ['Crawl worker lease expired', /interrupted before it finished/],
    ['Some internal-link observations could not be stored', /notes could be saved/],
    ['getaddrinfo ENOTFOUND example.test', /could not be reached/],
    ['pg: relation "secret" does not exist', /stopped before it finished/],
];

test('known crawl failures become plain English and keep the original note aside', () => {
    for (const [raw, explanation] of cases) {
        const copy = crawlFailureCopy(raw);
        assert.match(copy.explanation, explanation, raw);
        assert.doesNotMatch(copy.explanation, /ENOTFOUND|pg:|public addresses|HTTP 500|lease expired/);
        if (copy.explanation === raw) assert.equal(copy.detail, '');
        else assert.equal(copy.detail, raw);
    }
    assert.deepEqual(crawlFailureCopy(''), {
        explanation: 'The last crawl stopped before it finished.',
        detail: '',
    });
    assert.deepEqual(crawlFailureCopy(undefined), {
        explanation: 'The last crawl stopped before it finished.',
        detail: '',
    });
});
