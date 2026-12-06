import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// docs/phase09-production-preflight.sql is pasted into a SQL editor that sits between the operator and PostgreSQL. A
// failure that reads `relation "it" does not exist` came from the words "call into it" inside a text value: a tool that
// reads the script for table names takes the word after `into` for one. PostgreSQL itself accepts the text. These
// tests keep the file free of everything of that kind, and keep it read-only and complete.
const preflight = readFileSync(new URL('../docs/phase09-production-preflight.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261206100110_informational_pages.sql', import.meta.url), 'utf8');

type Token = { kind: 'comment' | 'literal' | 'code'; text: string };
export function tokens(sql: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < sql.length) {
    if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i);
      out.push({ kind: 'comment', text: sql.slice(i, end < 0 ? sql.length : end) });
      i = end < 0 ? sql.length : end;
    } else if (sql[i] === "'") {
      let j = i + 1;
      for (;;) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") { j += 1; break; } else if (j >= sql.length) break; else j += 1;
      }
      out.push({ kind: 'literal', text: sql.slice(i, j) });
      i = j;
    } else {
      let j = i;
      while (j < sql.length && !sql.startsWith('--', j) && sql[j] !== "'") j += 1;
      out.push({ kind: 'code', text: sql.slice(i, j) });
      i = j;
    }
  }
  return out;
}

/** A keyword that a table-name reader would follow, then a word: `into it`, `from the`, `join x`. */
const NAME_AFTER_KEYWORD = /\b(from|join|into|table|only|call|lock|using)\s+[a-z_(]/i;
const problemsIn = (token: Token): string[] => [
  token.text.includes(';') ? 'semicolon' : '',
  token.kind === 'literal' && token.text.slice(1, -1).includes("''") ? 'doubled quote' : '',
  /\/\*|\*\//.test(token.text) ? 'block comment marker' : '',
  NAME_AFTER_KEYWORD.test(token.text) ? 'keyword followed by a word' : '',
].filter(Boolean);

describe('the scanner itself', () => {
  it('flags the text that failed in production, and the other shapes a statement splitter or name reader mistakes', () => {
    expect(problemsIn({ kind: 'literal', text: "'schema private usable (triggers and constraints call into it)'" })).toEqual(['keyword followed by a word']);
    expect(problemsIn({ kind: 'literal', text: "'OK: the migration''s position change'" })).toEqual(['doubled quote']);
    expect(problemsIn({ kind: 'literal', text: "'REVIEW: older than 15; the docs record 17'" })).toEqual(['semicolon']);
    expect(problemsIn({ kind: 'comment', text: '-- counts from the administrator tables' })).toEqual(['keyword followed by a word']);
    expect(problemsIn({ kind: 'literal', text: "'OK: seeded page'" })).toEqual([]);
  });

  it('reads literals with doubled quotes and comments the way PostgreSQL does', () => {
    const found = tokens("select 'it''s -- not a comment' -- a comment ; with a semicolon\n, 1;");
    expect(found.map((token) => token.kind)).toEqual(['code', 'literal', 'code', 'comment', 'code']);
  });
});

describe('docs/phase09-production-preflight.sql', () => {
  const found = tokens(preflight);
  const code = found.filter((token) => token.kind === 'code').map((token) => token.text).join('');

  it('has no text value or comment that a splitter or table-name reader could mistake for SQL', () => {
    const offenders = found.filter((token) => token.kind !== 'code').flatMap((token) => problemsIn(token).map((reason) => `${reason}: ${token.text.trim().slice(0, 90)}`));
    expect(offenders).toEqual([]);
  });

  it('is one statement: a single SELECT that ends with its only semicolon', () => {
    expect(code.match(/;/g)).toHaveLength(1);
    expect(code.trim().endsWith(';')).toBe(true);
    expect(code.trim().toLowerCase().startsWith('select')).toBe(true);
  });

  it('is read-only: no statement other than select, and no data-changing or locking keyword outside text', () => {
    expect(code).not.toMatch(/\b(insert|update|delete|alter|create|drop|grant|revoke|truncate|begin|commit|rollback|savepoint|call|do|copy|lock|set|reset|vacuum|analyze|refresh|notify|listen|comment|merge)\b/i);
    // Privilege names only appear as arguments of the privilege functions.
    for (const [, privilege] of preflight.matchAll(/'(INSERT|UPDATE|DELETE)'/g)) expect(privilege).toBeTruthy();
    expect(preflight.match(/\b(?:has_table_privilege|has_schema_privilege|has_function_privilege|pg_has_role)\(/g)?.length).toBeGreaterThan(5);
  });

  it('reads a relation by object, never by a text value read as a relation name', () => {
    expect(code).not.toMatch(/has_table_privilege\(\s*[^,]+,\s*'/);
  });

  it('returns one result: every check is a row with the same four columns', () => {
    expect(code).toMatch(/select sec, item, value, verdict\s+from \(/i);
    expect(code).toMatch(/\) as checks\s+order by o, sec, item;/i);
  });

  it('checks every object, name and column the migration assumes or creates', () => {
    const names = new Set<string>([
      '20261203090210', '20261206100110', 'pages_slug_check', 'pages_public_read', 'pages_admin_all', 'pages_revision',
      'is_admin_authorized', 'record_slug_redirect', 'schema_migrations', 'admin_activity', 'admin_sessions', 'admin_users', 'redirects',
    ]);
    for (const [, name] of migration.matchAll(/create trigger (\w+)/g)) names.add(name!);
    for (const [, name] of migration.matchAll(/add constraint (\w+)/g)) names.add(name!);
    for (const [, name] of migration.matchAll(/add column (\w+)/g)) names.add(name!);
    for (const [, name] of migration.matchAll(/create or replace function (?:private|public)\.(\w+)\(/g)) names.add(name!);
    for (const [, name] of migration.matchAll(/(?:drop|create) policy (\w+)/g)) names.add(name!);
    expect(names.size).toBeGreaterThan(15);
    for (const name of names) expect(preflight, name).toContain(name);
  });

  it('lists the same reserved addresses as the migration, so a conflicting page is found before the migration is', () => {
    const list = (text: string) => [...(/array\[([^\]]*)\]/.exec(text)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
    const inMigration = list(migration.slice(migration.indexOf('reserved_page_slug')));
    const inPreflight = list(preflight.slice(preflight.indexOf("'slugs that are reserved by the new rules'")).replace("'create' || '-image'", "'create-image'"));
    expect(inPreflight).toEqual(inMigration);
  });
});
