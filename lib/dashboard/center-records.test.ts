import test from 'node:test';
import assert from 'node:assert/strict';
import { recordInput, ruleFor, templates } from './center-records';
const subject = '11111111-1111-4111-8111-111111111111';
const audit = {
    kind: 'audit',
    subject,
    revision: 0,
    key: 'onboarding',
    body: { decision: 'Never onboarded', reason: 'Cancelled' },
};
const valid = (input: unknown) => recordInput.safeParse(input).success;
test('review records require a reason and reject spoofed identity or revision', () => {
    assert.ok(valid(audit));
    assert.ok(valid({ ...audit, key: subject }));
    assert.ok(!valid({ ...audit, body: { ...audit.body, reason: ' ' } }));
    assert.ok(!valid({ ...audit, owner_id: subject }));
    assert.ok(!valid({ ...audit, revision: -1 }));
});
test('private weekly notes require a Monday and exactly six prompts', () => {
    const note = {
        kind: 'checkin',
        subject,
        key: '2026-12-14',
        revision: 1,
        body: { notes: Array(6).fill('sample') },
    };
    assert.ok(valid(note));
    assert.ok(!valid({ ...note, key: '2026-12-15' }));
    assert.ok(!valid({ ...note, body: { notes: [] } }));
    assert.ok(!valid({ ...note, kind: 'event' }));
});
test('industry drafts have valid rules and names', () => {
    for (const key of Object.values(templates).flat()) {
        assert.ok(
            valid({ kind: 'event', key, subject, revision: 0, body: { rule: ruleFor(key), assignee: subject } }),
        );
    }
    assert.match(ruleFor('qualified_call'), /greater than 60/);
    assert.match(ruleFor('property_outbound_click'), /destination URL/);
});
