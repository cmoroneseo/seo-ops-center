const topics = [
    ['Air conditioning', /\b(ac|a\/c|air condition(?:er|ing)|cooling)\b/i],
    ['Heating', /\b(furnaces?|heating|heat pumps?)\b/i],
    ['Repairs', /\b(repairs?|repaired|fixed|fixing)\b/i],
    ['Installation', /\b(install(?:ation|ers?|ed)?|replacement|replaced)\b/i],
    ['Maintenance', /\b(maintenance|tune[ -]?ups?|inspections?)\b/i],
    ['Response time', /\b(on time|same[ -]day|promptly|prompt|late|quickly|waiting)\b/i],
    ['Costs and estimates', /\b(prices?|pricing|estimates?|quotes?|costs?|expensive)\b/i],
    ['Clear communication', /\b(explain(?:ed|ing)?|communication|walked me through|options)\b/i],
    ['Cleanliness', /\b(clean(?:ed)?|tidy|spotless|mess)\b/i],
] as const;

export async function scanReviews(location: string, token: string, request = fetch) {
    if (!/^(accounts\/\d+\/)?locations\/\d+$/.test(location)) throw Error('Location unavailable');
    const options = { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store',
        redirect: 'error', signal: AbortSignal.timeout(24000) } as const;
    // The property picker saves a location without its parent account.
    let paths = [location];
    if (location.startsWith('locations/')) {
        const accounts = await request('https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20', options);
        if (!accounts.ok) throw Error('Account unavailable');
        const rows: {name:string}[] = (await accounts.json()).accounts ?? [];
        paths = rows.filter(row => /^accounts\/\d+$/.test(row.name)).map(row => row.name + '/' + location);
    }
    for (const path of paths) {
        const seen = new Set<string>();
        const counts = topics.map(() => 0);
        let written = 0;
        let cursor = '';
        for (let page = 0; page < 20; page++) {
            const query = new URLSearchParams({pageSize:'50', orderBy:'updateTime desc'});
            if (cursor) query.set('pageToken', cursor);
            const response = await request('https://mybusiness.googleapis.com/v4/' + path + '/reviews?' + query, options);
            if (!page && [403,404].includes(response.status)) break;
            if (!response.ok) throw Error('Reviews unavailable');
            const data = await response.json();
            for (const review of data.reviews ?? []) {
                if (!review.reviewId || seen.has(review.reviewId)) continue;
                seen.add(review.reviewId);
                if (!review.comment?.trim()) continue;
                written++;
                topics.forEach(([,pattern], i) => { if (pattern.test(review.comment)) counts[i]++; });
            }
            cursor = data.nextPageToken;
            if (!cursor || page === 19) return {
                scanned: seen.size, written, limited: !!cursor,
                topics: topics.map(([label], i) => ({label, count:counts[i]}))
                    .filter(row => row.count >= 2).sort((a,b) => b.count - a.count),
            };
        }
    }
    throw Error('Location unavailable');
}

export type ReviewSummary = Awaited<ReturnType<typeof scanReviews>>;
