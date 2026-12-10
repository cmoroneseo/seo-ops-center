import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { ClientKeywordProvider, useSharedClientKeywords } from '../../components/guided-setup/ClientKeywordProvider.tsx';

const clientId = 'abcdef01-2345-4678-9abc-def012345678';

function Probe() {
    return createElement('span', null, String(useSharedClientKeywords(clientId)));
}

// The workspace layout (a server component) renders this export. React cannot
// render a bare Context.Provider object across that boundary, which crashed
// every client workspace page with React error #306.
test('ClientKeywordProvider is a function component that server layouts can render', () => {
    assert.equal(typeof ClientKeywordProvider, 'function');
});

test('ClientKeywordProvider shares the allowlisted client id with descendants', () => {
    const render = (value: string | null) => renderToStaticMarkup(
        createElement(ClientKeywordProvider, { value }, createElement(Probe)),
    );
    assert.equal(render(clientId.toUpperCase()), '<span>true</span>');
    assert.equal(render(null), '<span>false</span>');
});
