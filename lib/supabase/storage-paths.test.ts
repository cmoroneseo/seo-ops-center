import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campaignScreenshotPath, clientLogoPath } from './storage-paths';

const organizationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test('client logo replacements use a stable key under the client organization', () => {
    assert.equal(clientLogoPath(organizationId, 'client-id', 'brand.webp'), `${organizationId}/client-id/logo.webp`);
});

test('campaign and report screenshots use a file key under their organization', () => {
    const [folder, file, ...rest] = campaignScreenshotPath(organizationId, 'heatmap.png').split('/');
    assert.equal(folder, organizationId);
    assert.match(file, /^\d+-[a-z0-9]*\.png$/);
    assert.deepEqual(rest, []);
});
