import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('the ledger opens a task with the query parameter the Tasks page reads', () => {
    const inspector = readFileSync(new URL('../../components/timesheets/LedgerInspector.tsx', import.meta.url), 'utf8');
    const tasks = readFileSync(new URL('../../app/(dashboard)/tasks/page.tsx', import.meta.url), 'utf8');

    assert.match(inspector, /\/tasks\?task=\$\{encodeURIComponent\(row\.taskId\)\}/);
    assert.match(tasks, /searchParams\.get\('task'\)/);
});

test('the inspector exposes paused edits only to managers through the trim route and shows audit', () => {
    const inspector = readFileSync(new URL('../../components/timesheets/LedgerInspector.tsx', import.meta.url), 'utf8');
    const shell = readFileSync(new URL('../../components/timesheets/TimesheetsShell.tsx', import.meta.url), 'utf8');
    const route = readFileSync(new URL('../../app/api/timesheets/ledger/[timeLogId]/trim/route.ts', import.meta.url), 'utf8');

    assert.match(inspector, /pausedBotTimer && entry.isBotTimer && onPausedTrimSaved/);
    assert.match(shell, /onPausedTrimSaved=\{isManager \? load : undefined\}/);
    assert.match(inspector, /Edit time/);
    assert.match(inspector, /role="alert"/);
    assert.match(inspector, /Trimmed from/);
    assert.match(inspector, /\/api\/timesheets\/ledger\/\$\{encodeURIComponent\(entry\.id\)\}\/trim/);
    assert.match(route, /getAuthenticatedActor/);
    assert.match(route, /savePausedTrim/);
    assert.doesNotMatch(route + inspector, /updateTimeLog|syncTimesheet|EditTimeLogSheet/);
});

test('the inspector explains capped timers to all staff and offers review actions only to managers', () => {
    const inspector = readFileSync(new URL('../../components/timesheets/LedgerInspector.tsx', import.meta.url), 'utf8');
    const shell = readFileSync(new URL('../../components/timesheets/TimesheetsShell.tsx', import.meta.url), 'utf8');
    const workspace = readFileSync(new URL('../../app/(dashboard)/workspace/[id]/page.tsx', import.meta.url), 'utf8');

    assert.match(inspector, /const cappedBotTimer = entry\.status === 'needs_review'/);
    assert.match(inspector, /\{cappedBotTimer && \([\s\S]*?Stopped at the timer cap\. Accept it to count it, or void it\./);
    assert.match(inspector, /\{cappedBotTimer && entry\.isBotTimer && onNeedsReviewResolved && \(\s*<>\s*<NeedsReviewActions entry=\{entry\} onResolved=\{onNeedsReviewResolved\}/);
    assert.match(shell, /onNeedsReviewResolved=\{isManager \? load : undefined\}/);
    assert.match(inspector, /Accept time/);
    assert.match(inspector, /Void entry/);
    assert.match(inspector, /\{entry\.clientId && \(\s*<Link href=\{`\/workspace\/\$\{entry\.clientId\}`\}[\s\S]*?Edit hours or send to Basecamp/);
    assert.match(workspace, /<ActivityFeed client=\{client\}/);
    assert.doesNotMatch(inspector, /client activity feed/i);
});

test('void requires inline confirmation and errors are announced', () => {
    const inspector = readFileSync(new URL('../../components/timesheets/LedgerInspector.tsx', import.meta.url), 'utf8');
    const actions = inspector.slice(inspector.indexOf('function NeedsReviewActions'), inspector.indexOf('export function LedgerInspector'));

    assert.match(actions, /onClick=\{\(\) => void resolve\('accept'\)\}/);
    assert.match(actions, /setConfirmingVoid\(!confirmingVoid\);\s*\}\}>\s*Void entry/);
    assert.match(actions, /\{confirmingVoid && \(\s*<form[^>]*onSubmit=\{event => \{\s*event\.preventDefault\(\);\s*void resolve\('void'\)/);
    assert.match(actions, /Void this entry\? It stays in the history but stops counting\. This can&apos;t be undone here\./);
    assert.match(actions, /Note \(optional\)/);
    assert.match(actions, /<button type="submit" disabled=\{saving !== null\}[^>]*>\s*\{saving === 'void' \? 'Voiding…' : 'Confirm void'\}/);
    assert.match(actions, /\/api\/timesheets\/ledger\/\$\{encodeURIComponent\(entry\.id\)\}\/review/);
    assert.match(actions, /method: 'POST'/);
    assert.match(actions, /await onResolved\(\)/);
    assert.match(actions, /role="alert"/);
});
