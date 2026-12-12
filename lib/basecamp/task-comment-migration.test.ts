import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('migration 179 adds only a partial unique index for Basecamp comments and is mirrored', () => {
    const migration = readFileSync(new URL('../../migrations/179_task_comments_basecamp_comment_id_unique.sql', import.meta.url), 'utf8');
    const schema = readFileSync(new URL('../../schema.sql', import.meta.url), 'utf8');
    const sql = migration.replace(/^--.*$/gm, '').trim();

    assert.match(sql, /^create unique index if not exists task_comments_basecamp_comment_id_key\s+on public\.task_comments\s*\(basecamp_comment_id\)\s+where basecamp_comment_id is not null;$/i);
    assert.doesNotMatch(sql, /\b(drop|truncate|update|delete)\b/i);
    assert.ok(schema.includes(migration.trim()));
});
