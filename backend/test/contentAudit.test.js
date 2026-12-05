const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * scripts/content-audit.js lists events the content rule would flag. The owner
 * asked (2026-12-04) that existing events are NEVER deleted or suspended by it.
 * The script holds that three ways (its header says which); this test pins the
 * two that can be read off the file, so a later edit cannot quietly add a write.
 */
const FILE = path.join(__dirname, '..', 'scripts', 'content-audit.js');
const source = fs.readFileSync(FILE, 'utf8');

// The code only: block comments, line comments and the shebang removed, so a
// sentence like "it never deletes" in the header is not mistaken for SQL.
const code = source
  .replace(/^#!.*\n/, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

test('every query runs in a read-only transaction that is rolled back', () => {
  assert.match(code, /db\.query\('BEGIN TRANSACTION READ ONLY'\)/);
  assert.match(code, /db\.query\('ROLLBACK'\)/);
  assert.doesNotMatch(code, /\bCOMMIT\b/i, 'nothing is ever committed');
  // The transaction starts before the first real query.
  assert.ok(code.indexOf('BEGIN TRANSACTION READ ONLY') < code.indexOf('FROM events'));
});

test('the script contains no write statement', () => {
  for (const word of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'DROP', 'ALTER', 'CREATE', 'GRANT', 'UPSERT', 'MERGE']) {
    assert.doesNotMatch(code, new RegExp(`['\`"\\s(]${word}\\b`, 'i'), `${word} must not appear in the audit`);
  }
});

test('the script loads nothing that changes events', () => {
  // Only the pure word rules: no Supabase client, no publishing, no review,
  // no moderation, no email — and no call to the admin API.
  const required = [...code.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  for (const r of required) {
    assert.ok(
      ['node:path', 'dotenv', 'pg', '../services/contentRule', './db'].includes(r),
      `unexpected dependency ${r}`,
    );
  }
  // It prints admin links for a person to open, but makes no request itself:
  // no fetch, and (checked above) no http client or API module loaded.
  assert.doesNotMatch(code, /\bfetch\(|XMLHttpRequest|axios/);
});

test('the word rules it loads are pure (no database, no network)', () => {
  const rule = fs.readFileSync(path.join(__dirname, '..', 'services', 'contentRule.js'), 'utf8');
  assert.doesNotMatch(rule, /require\(['"][^'"]*(supabase|pg|https?|emailService|eventPublishing)['"]\)/);
});
