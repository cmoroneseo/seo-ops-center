import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const shell = readFileSync(new URL('../../components/dashboard/DashboardShell.tsx', import.meta.url), 'utf8');
const nav = readFileSync(new URL('../../components/dashboard/MobileNav.tsx', import.meta.url), 'utf8');
const feedback = readFileSync(new URL('../../components/feedback/FeedbackWidget.tsx', import.meta.url), 'utf8');
const timer = readFileSync(new URL('../../components/timer/FloatingTimer.tsx', import.meta.url), 'utf8');

function classLines(source: string, marker: string): string[] {
    return source.split('\n').filter(line => line.includes(marker));
}

test('mobile page padding clears the feedback button', () => {
    const bottom = Number(feedback.match(/bottom-\[(\d+(?:\.\d+)?)rem\]/)?.[1]);
    const buttonHeightRem = 2.75; // h-11
    assert.equal(bottom, 10.5);
    assert.match(shell, /pb-\[14rem\]/);
    assert.ok(14 >= bottom + buttonHeightRem);
    assert.match(shell, /overflow-hidden p-0 pt-14 pb-\[14rem\] lg:pt-0 lg:pb-0/);
    assert.match(shell, /pb-\[14rem\] lg:pt-8 lg:pb-36/);
});

test('desktop page padding clears the stacked timer and feedback buttons', () => {
    const feedbackBottomPx = Number(feedback.match(/lg:bottom-\[(\d+)px\]/)?.[1]);
    const buttonHeightPx = 44; // h-11
    assert.equal(feedbackBottomPx, 88);
    assert.match(shell, /lg:pb-36/);
    assert.ok(36 * 4 >= feedbackBottomPx + buttonHeightPx);
});

test('the open mobile menu and client switcher sit above the floating buttons', () => {
    const overlays = classLines(nav, 'fixed inset-0');
    assert.equal(overlays.length, 2);
    for (const line of overlays) {
        assert.match(line, /z-\[60\]/);
        assert.equal(line.includes('z-50'), false);
    }

    const feedbackButton = classLines(feedback, 'fixed bottom-[10.5rem]');
    const timerButtons = classLines(timer, 'fixed bottom-24');
    assert.equal(feedbackButton.length, 1);
    assert.ok(timerButtons.length >= 1);
    for (const line of [...feedbackButton, ...timerButtons]) {
        assert.match(line, /\bz-50\b/);
        assert.equal(line.includes('z-['), false);
    }
});
