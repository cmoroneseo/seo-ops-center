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

test('the task time rows use member edit permissions and reload after saving in the shared sheet', () => {
    const task = readFileSync(new URL('../../components/tasks/TaskDetailModal.tsx', import.meta.url), 'utf8');

    assert.match(task, /const \{ role, userId \} = useCurrentMember\(\)/);
    assert.match(task, /<TaskTimeLogRow[\s\S]*?onEdit=\{canEditTimeLog\(\{\s*role,\s*currentUserId: userId,\s*entry: \{ userId: log\.userId, isBot: Boolean\(log\.botKeyId\), status: log\.status \},\s*\}\) \? \(\) => setEditingLog\(log\) : undefined\}/);
    assert.match(task, /\{onEdit && \(\s*<button[^>]*onClick=\{onEdit\} aria-label="Edit time entry"/);
    assert.match(task, /import \{ EditTimeLogSheet \} from '@\/components\/timer\/EditTimeLogSheet'/);
    assert.match(task, /<EditTimeLogSheet[\s\S]*?log=\{editingLog\}[\s\S]*?onSaved=\{saved => \{[^}]*void loadTaskData\(\)/);
});

test('the ledger asks the shell to load and edit only permitted finalized entries in the shared sheet', () => {
    const inspector = readFileSync(new URL('../../components/timesheets/LedgerInspector.tsx', import.meta.url), 'utf8');
    const shell = readFileSync(new URL('../../components/timesheets/TimesheetsShell.tsx', import.meta.url), 'utf8');

    assert.match(inspector, /\{entry.status === 'logged' && onEditEntry && canEditEntry\?\.\(entry\) && \(\s*<button[^>]*aria-label="Edit time entry" onClick=\{\(\) => onEditEntry\(entry\.id\)\}/);
    assert.match(shell, /const \{ role, userId, isLoading: memberLoading \} = useCurrentMember\(\)/);
    assert.match(shell, /function canEditEntry\([\s\S]*?return [^\n]*&& canEditTimeLog\(\{\s*role,\s*currentUserId: userId,\s*entry: \{ userId: entry\.userId, isBot: Boolean\(entry\.isBotTimer\), status: entry\.status \}/);
    assert.match(shell, /<LedgerInspector[\s\S]*?canEditEntry=\{canEditEntry\}\s*onEditEntry=\{entryId => void openEntryEditor\(entryId\)\}/);
    assert.match(shell, /await getTimeLogById\(entryId\)/);
    assert.match(shell, /import \{ EditTimeLogSheet \} from '@\/components\/timer\/EditTimeLogSheet'/);
    assert.match(shell, /<EditTimeLogSheet[\s\S]*?log=\{entryEdit\.log\}[\s\S]*?onSaved=\{\(\) => \{[^}]*void load\(\)/);
});

test('the shared editor saves only changed fields and waits for an in-place Basecamp result', () => {
    const sheet = readFileSync(new URL('../../components/timer/EditTimeLogSheet.tsx', import.meta.url), 'utf8');
    const data = readFileSync(new URL('../supabase/time-logs.ts', import.meta.url), 'utf8');
    const update = data.slice(data.indexOf('export async function updateTimeLog'), data.indexOf('export async function deleteTimeLog'));

    assert.match(sheet, /const patch = buildTimeLogEditPatch\(log,/);
    assert.match(sheet, /if \(!Object\.keys\(patch\)\.length && !placement\.window\) \{\s*onClose\(\);\s*return;/);
    assert.match(sheet, /<textarea\s+id="edit-log-description"[^>]*\brequired=\{log\.description\.trim\(\) !== ''\}/);
    assert.match(sheet, /<label htmlFor="edit-log-description"[^>]*>\s*Description\{log\.description\.trim\(\) !== '' \? ' \*' : ''\}\s*<\/label>/);
    assert.match(sheet, /!CATEGORIES\.includes\(log\.category\) && <option value=\{log\.category\}/);
    assert.match(sheet, /id="edit-log-minutes"[\s\S]*?roundLoggedHours\(Number\(value\) \/ 60\)/);
    assert.match(update, /const basecamp = pushTimeLogToBasecamp\(id, false\);\s*return noteTimeLogSaved\(\{ success: true, basecamp \}\)/);
    assert.match(sheet, /if \(log\.basecampEntryId && result\.basecamp\) \{[\s\S]*?await waitForBasecamp\(result\.basecamp\)/);
    assert.match(sheet, /isBasecampConflict\(saved\.basecampSyncError\)\s*\? BASECAMP_EDIT_CONFLICT_MESSAGE/);
    assert.match(sheet, /onClick=\{\(\) => onSaved\(pendingSaved\)\}[^>]*>\s*Done/);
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
