import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function buttonStyles(path: string, marker: string, count = 1): string[] {
    const source = readFileSync(path, 'utf8');
    const buttons = [...source.matchAll(/<button\b[\s\S]*?<\/button>/g)]
        .map(([button]) => button)
        .filter(button => button.includes(marker));

    assert.equal(buttons.length, count, `${path} – ${marker}`);
    return buttons.map(button => button.split('className=')[1].split('\n')[0]);
}

const primaryButtons = [
    ['app/(dashboard)/tasks/page.tsx', 'setIsCreateOpen(true)'],
    ['components/tasks/CreateTaskModal.tsx', 'type="submit"'],
    ['components/tasks/TaskTemplateModal.tsx', 'onClick={handleSubmit}'],
    ['components/tasks/TaskTemplateLibrary.tsx', 'onClick={openCreate}', 2],
    ['components/tasks/TaskDetailModal.tsx', 'onClick={handlePostComment}'],
    ['components/campaign/QuestionnaireImportModal.tsx', 'handleExtract(pasteText)'],
    ['components/campaign/QuestionnaireImportModal.tsx', 'onConfirm(data)'],
    ['components/reports/MarketingPlanReportBlock.tsx', 'onChangeView(mode)'],
    ['components/reports/ReportBlocks.tsx', '{ viewMode: mode }'],
    ['components/reports/ReportBlocks.tsx', '{ position: pos }'],
] as const;

for (const [path, marker, count] of primaryButtons) {
    test(`uses the brand primary for ${marker} in ${path}`, () => {
        for (const styles of buttonStyles(path, marker, count)) {
            assert.match(styles, /(?:^|['"\s])bg-primary\s/);
            assert.match(styles, /\btext-primary-foreground\b/);
            assert.match(styles, /\bhover:bg-primary\/90\b/);
            assert.doesNotMatch(styles, /(?:bg|shadow)-red-/);
        }
    });
}

test('keeps the disabled Post Comment button readable', () => {
    const [styles] = buttonStyles('components/tasks/TaskDetailModal.tsx', 'onClick={handlePostComment}');
    assert.match(styles, /\btext-xs\b/);
    assert.match(styles, /\bdisabled:bg-muted\b/);
    assert.match(styles, /\bdisabled:text-muted-foreground\b/);
    assert.doesNotMatch(styles, /text-\[10px\]|disabled:opacity-50/);
});

test('uses the danger token on the task delete confirmation', () => {
    const [styles] = buttonStyles('components/tasks/TaskDetailModal.tsx', 'Yes, delete');
    assert.match(styles, /(?:^|\s)bg-destructive\s/);
    assert.match(styles, /\bhover:bg-destructive\/90\b/);
    assert.doesNotMatch(styles, /bg-(?:primary|red-)/);
});
