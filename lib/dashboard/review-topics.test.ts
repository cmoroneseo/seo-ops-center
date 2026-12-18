import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanReviews } from './review-topics.ts';

test('resolves the selected location, counts once per review and returns no excerpts', async () => {
    const responses = [
        {accounts:[{name:'accounts/7'}]},
        {reviews:[{reviewId:'1',comment:'Private name. AC repair repair'}, {reviewId:'2'}], nextPageToken:'more'},
        {reviews:[{reviewId:'1',comment:'repair'}, {reviewId:'3',comment:'Late repair'}]},
    ];
    const urls:string[] = [];
    const result = await scanReviews('locations/9','token',async (url, options) => {
        urls.push(String(url));
        assert.equal(options?.cache,'no-store');
        return Response.json(responses.shift());
    });
    assert.match(urls[1],/accounts\/7\/locations\/9\/reviews/);
    assert.match(urls[2],/pageToken=more/);
    assert.deepEqual(result,{scanned:3,written:2,limited:false,topics:[{label:'Repairs',count:2}]});
});

test('rejects malformed locations before requesting Google data',async () => {
    let calls = 0;
    await assert.rejects(scanReviews('locations/../2','token',async () => {calls++;return Response.json({});}));
    assert.equal(calls,0);
});

test('a failed next page never produces a misleading partial report',async () => {
    let calls = 0;
    await assert.rejects(scanReviews('accounts/7/locations/9','token',async () =>
        calls++ ? new Response(null,{status:429}) : Response.json({nextPageToken:'more'})));
});

test('marks capped scans and bounds repeated pagination',async () => {
    let calls = 0;
    const result = await scanReviews('accounts/7/locations/9','token',async () => {
        calls++;
        return Response.json({nextPageToken:'more'});
    });
    assert.equal(calls,20);
    assert.equal(result.limited,true);
});
