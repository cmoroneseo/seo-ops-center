import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { requireOrganizationAdmin } from '@/lib/security/tenant-authz';
import { checkSemrushApiKey } from '@/lib/semrush/client';
import { SELECTED_ORG_COOKIE } from '@/lib/theme/cookie';

export const dynamic = 'force-dynamic';

const failureMessages = {
    missing_key: 'No API key is set for this project.',
    invalid_key: 'The API key was rejected.',
    unreachable: 'The service could not be reached.',
    unexpected_response: 'The service returned a response we could not read.',
};

export async function GET(request: NextRequest) {
    const organizationId = request.nextUrl.searchParams.get('organizationId')
        ?? (await cookies()).get(SELECTED_ORG_COOKIE)?.value;
    const auth = await requireOrganizationAdmin(organizationId);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

    // Next.js 15 traces full fetch URLs. Use the underlying fetch for this query credential.
    const fetch = globalThis.fetch as typeof globalThis.fetch & { _nextOriginalFetch?: typeof globalThis.fetch };
    const result = await checkSemrushApiKey({ fetchImpl: fetch._nextOriginalFetch ?? fetch });
    return NextResponse.json({
        ok: result.ok,
        message: result.ok ? 'The API key is working.' : failureMessages[result.reason],
        keyLength: result.keyLength,
        hadWhitespace: result.hadWhitespace,
        hadWrappingQuotes: result.hadWrappingQuotes,
        ...(!result.ok && result.reason === 'invalid_key'
            ? { status: result.status, detail: result.detail }
            : {}),
        ...(!result.ok && result.reason === 'unexpected_response'
            ? { status: result.status, contentType: result.contentType }
            : {}),
    });
}
