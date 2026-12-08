// Safety layer of `scripts/backup.mjs restore`. Nothing here is used by `dump` or `verify`, and nothing here changes a backup file.
//
// It reads the already authenticated dump statement by statement and
//   1. omits the one `CREATE SCHEMA public;` that `pg_dump -n public` writes and an existing project cannot run;
//   2. makes the restoring role's default privileges neutral, so that the dump's own GRANT and REVOKE statements (which pg_dump
//      writes relative to PostgreSQL's built-in defaults) give exactly the source's privileges;
//   3. takes the expected row count of every table from the dump's own data sections;
//   4. refuses a target that holds anything the restore could collide with;
//   5. runs an ALTER DEFAULT PRIVILEGES statement only where the restoring role may, and otherwise leaves it out only after
//      finding the target's setting identical (the transaction fails if it is not);
//   6. compares functions, policies, triggers, indexes, constraints and privileges with the dump's own definitions.
// All checks run inside the restore's single transaction: a failed check is an error, and the error rolls everything back.

const refuse = (message) => { throw new Error(message); };

// ---------------------------------------------------------------------------------------------------------------------
// Reading the dump. The text is latin1-decoded, so one character is one byte; everything with a meaning to SQL is ASCII.

const IDENT_CHAR = /[A-Za-z0-9_$\u0080-ÿ]/;
const DOLLAR_TAG = /\$(?:[A-Za-z_\u0080-ÿ][A-Za-z0-9_\u0080-ÿ]*)?\$/y;

/** The end (exclusive) of the comment, string or quoted name that starts at `i`, or `i` itself when none starts there. */
function skipQuoted(sql, i) {
  const c = sql[i];
  if (c === '-' && sql[i + 1] === '-') { const end = sql.indexOf('\n', i); return end < 0 ? sql.length : end; }
  if (c === '/' && sql[i + 1] === '*') {
    let depth = 1; let at = i + 2;
    while (at < sql.length && depth) {
      if (sql[at] === '/' && sql[at + 1] === '*') { depth++; at += 2; } else if (sql[at] === '*' && sql[at + 1] === '/') { depth--; at += 2; } else at++;
    }
    if (depth) refuse('The dump holds an unfinished comment; nothing was sent to the target.');
    return at;
  }
  if (c === "'" || c === '"') {
    const escapes = c === "'" && /[eE]/.test(sql[i - 1] ?? '') && !IDENT_CHAR.test(sql[i - 2] ?? '');
    for (let at = i + 1; at < sql.length; at++) {
      if (escapes && sql[at] === '\\') { at++; continue; }
      if (sql[at] !== c) continue;
      if (sql[at + 1] === c) { at++; continue; }
      return at + 1;
    }
    refuse('The dump holds an unfinished string or name; nothing was sent to the target.');
  }
  if (c === '$' && !IDENT_CHAR.test(sql[i - 1] ?? '')) {
    DOLLAR_TAG.lastIndex = i;
    const tag = DOLLAR_TAG.exec(sql)?.[0];
    if (tag) {
      const end = sql.indexOf(tag, i + tag.length);
      if (end < 0) refuse('The dump holds an unfinished function body; nothing was sent to the target.');
      return end + tag.length;
    }
  }
  return i;
}

const NAME = '(?:"(?:[^"]|"")*"|[A-Za-z_\\u0080-\\u00ff][A-Za-z0-9_$\\u0080-\\u00ff]*)';
const QUALIFIED = `${NAME}\\.${NAME}`;
const COPY_FROM_STDIN = new RegExp(`^COPY\\s+(${QUALIFIED})\\s*\\(.*\\)\\s+FROM\\s+stdin;$`, 's');
const DUMP_END = '-- PostgreSQL database dump complete';

/**
 * Splits a plain-format dump into its top-level statements, COPY data sections and psql meta-commands. Text inside data,
 * strings, comments and function bodies is never mistaken for a statement.
 */
export function scanDump(sql) {
  const items = []; const dumpEnds = [];
  let i = 0;
  while (i < sql.length) {
    if (/\s/.test(sql[i])) { i++; continue; }
    if ((sql[i] === '-' && sql[i + 1] === '-') || (sql[i] === '/' && sql[i + 1] === '*')) {
      const end = skipQuoted(sql, i);
      if (sql.slice(i, end).trimEnd() === DUMP_END) dumpEnds.push(i);
      i = end; continue;
    }
    if (sql[i] === '\\') {
      const end = sql.indexOf('\n', i); const stop = end < 0 ? sql.length : end;
      items.push({ type: 'meta', start: i, end: stop, text: sql.slice(i, stop).trimEnd() });
      i = stop; continue;
    }
    const start = i; let depth = 0; let closed = false;
    while (i < sql.length) {
      const after = skipQuoted(sql, i);
      if (after !== i) { i = after; continue; }
      if (sql[i] === '(') depth++; else if (sql[i] === ')') depth--;
      else if (sql[i] === ';' && depth <= 0) { i++; closed = true; break; }
      i++;
    }
    if (!closed) refuse('The dump ends in the middle of a statement; nothing was sent to the target.');
    const item = { type: 'statement', start, end: i, text: sql.slice(start, i) };
    const copy = COPY_FROM_STDIN.exec(item.text);
    if (copy) {
      let at = sql.indexOf('\n', i) + 1; let rows = 0; let ended = false;
      while (at > 0 && at < sql.length) {
        const end = sql.indexOf('\n', at); const line = sql.slice(at, end < 0 ? sql.length : end);
        at = end < 0 ? sql.length : end + 1;
        if (line === '\\.') { ended = true; break; }
        rows++;
      }
      if (!ended) refuse(`The data section of ${copy[1]} is not ended; nothing was sent to the target.`);
      Object.assign(item, { type: 'copy', table: copy[1], rows });
      i = at;
    }
    items.push(item);
  }
  return { items, dumpEnds };
}

// ---------------------------------------------------------------------------------------------------------------------
// What the dump says the restored database must look like.

const CREATE_PUBLIC = /^create\s+schema\s+(?:if\s+not\s+exists\s+)?(?:"public"|public)(?![A-Za-z0-9_$])/i;
const TRANSACTION_CONTROL = /^(?:begin|start\s+transaction|commit|end|rollback|abort|savepoint|release|prepare\s+transaction|set\s+(?:session\s+|local\s+)?(?:role|session\s+authorization))\b/i;
const AUTH_TABLES = ['auth.users', 'auth.identities', 'auth.mfa_factors'];
const ownTable = (name) => /^(?:public|private)\./.test(name);
const unquote = (name) => (name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name);

const KINDS = { TABLES: 'r', SEQUENCES: 'S', FUNCTIONS: 'f', TYPES: 'T' };
const PRIVILEGE_LIST = '(ALL|[A-Z]+(?:\\s*,\\s*[A-Z]+)*)';
const DEFAULT_PRIVILEGE = new RegExp(`^ALTER DEFAULT PRIVILEGES FOR ROLE (${NAME}) IN SCHEMA (public|private) GRANT ${PRIVILEGE_LIST}\\s+ON (TABLES|SEQUENCES|FUNCTIONS|TYPES)\\s+TO (${NAME})( WITH GRANT OPTION)?;$`);
const PUBLIC_SCHEMA_PRIVILEGE = new RegExp(`^(GRANT|REVOKE) ${PRIVILEGE_LIST}\\s+ON SCHEMA public (?:TO|FROM) (${NAME})( WITH GRANT OPTION)?;$`);
/** A role as pg_dump writes it; the keyword PUBLIC (unquoted) becomes null. */
const roleName = (written) => (written === 'PUBLIC' ? null : unquote(written));
const privilegesOf = (written) => written.split(',').map((item) => item.trim());

/** The table constraints written inside a CREATE TABLE statement (pg_dump puts CHECK constraints there). Latin1 in and out. */
function inlineConstraints(statement) {
  const parts = []; let depth = 0; let from = -1;
  for (let i = 0; i < statement.length; i++) {
    const after = skipQuoted(statement, i);
    if (after !== i) { i = after - 1; continue; }
    if (statement[i] === '(') { if (++depth === 1) from = i + 1; } else if (statement[i] === ')') { if (--depth === 0) { parts.push(statement.slice(from, i)); break; } } else if (statement[i] === ',' && depth === 1) { parts.push(statement.slice(from, i)); from = i + 1; }
  }
  return parts.map((part) => new RegExp(`^CONSTRAINT (${NAME}) ([\\s\\S]+)$`).exec(part.trim())).filter(Boolean).map((match) => ({ name: match[1], definition: match[2] }));
}

/**
 * Prepares one verified dump for restoring. Returns the bytes to load (identical to the backup's except for the omitted
 * statement) and the expectations read from them. Throws, before anything is connected to, on anything unexpected.
 */
export function planRestore(plaintext, excludedData) {
  const sql = Buffer.from(plaintext).toString('latin1');
  const utf8 = (text) => Buffer.from(text, 'latin1').toString('utf8');
  const { items, dumpEnds } = scanDump(sql);
  if (dumpEnds.length !== 2) refuse('The backup does not hold exactly two complete dumps; nothing was sent to the target.');

  const created = []; const copies = new Map(); const grants = []; const rls = []; const forced = []; const policies = []; const schemaStatements = [];
  const routines = []; const triggers = []; const triggerStates = []; const indexes = []; const constraints = []; const defaults = []; const publicSchema = [];
  for (const item of items) {
    // Anything that could end or leave the single transaction, or run something other than SQL, is refused.
    if (item.type === 'meta') {
      if (!/^\\(?:restrict|unrestrict)\s+\S+$/.test(item.text)) refuse('The dump holds an unexpected psql command; nothing was sent to the target.');
      continue;
    }
    if (item.type === 'copy') {
      const table = utf8(item.table);
      if (!ownTable(table) && !AUTH_TABLES.includes(table)) refuse(`The dump holds data for ${table}, which this restore does not handle; nothing was sent to the target.`);
      if (copies.has(table)) refuse(`The dump holds two data sections for ${table}; nothing was sent to the target.`);
      copies.set(table, item.rows);
      continue;
    }
    const text = utf8(item.text);
    if (TRANSACTION_CONTROL.test(text)) refuse('The dump holds a transaction or role command; nothing was sent to the target.');
    if (CREATE_PUBLIC.test(text)) schemaStatements.push(item);
    let match;
    if ((match = /^CREATE\s+(?:UNLOGGED\s+)?TABLE\s+([^\s(]+)/i.exec(text)) && ownTable(match[1])) {
      created.push(match[1]);
      for (const constraint of inlineConstraints(item.text)) constraints.push({ table: match[1], name: unquote(utf8(constraint.name)), definition: utf8(constraint.definition) });
    } else if (/^(?:GRANT|REVOKE)\b/i.test(text)) {
      if (!/\sON\s/i.test(text)) refuse('The dump holds a role membership change; nothing was sent to the target.');
      grants.push(item.text);
      if (/\sON\s+SCHEMA\s+public\s/i.test(text)) {
        if (!(match = PUBLIC_SCHEMA_PRIVILEGE.exec(text))) refuse('The dump changes privileges on schema public in a form this restore cannot check; nothing was sent to the target.');
        publicSchema.push({ grant: match[1] === 'GRANT', privileges: privilegesOf(match[2]), role: roleName(match[3]), grantable: Boolean(match[4]) });
      }
    } else if (/^ALTER\s+DEFAULT\s+PRIVILEGES\b/i.test(text)) {
      if (!(match = DEFAULT_PRIVILEGE.exec(text)) || !(item.start > dumpEnds[0])) refuse('The dump holds a default-privilege statement in a form this restore cannot check; nothing was sent to the target.');
      defaults.push({ item, statement: text, role: unquote(match[1]), schema: match[2], privileges: privilegesOf(match[3]), kind: KINDS[match[4]], grantee: roleName(match[5]), grantable: Boolean(match[6]) });
    } else if ((match = /^ALTER\s+TABLE\s+(?:ONLY\s+)?(\S+)\s+(ENABLE|FORCE)\s+ROW\s+LEVEL\s+SECURITY;$/i.exec(text))) (match[2].toUpperCase() === 'ENABLE' ? rls : forced).push(match[1]);
    else if ((match = new RegExp(`^CREATE\\s+POLICY\\s+(${NAME})\\s+ON\\s+(${QUALIFIED})`, 'i').exec(item.text))) policies.push({ name: unquote(utf8(match[1])), table: utf8(match[2]), statement: text });
    else if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\s/i.test(text)) routines.push(text.replace(/^CREATE\s+(?:OR\s+REPLACE\s+)?/i, 'CREATE OR REPLACE '));
    else if (/^CREATE\s+(?:CONSTRAINT\s+)?TRIGGER\s/i.test(text)) triggers.push(text);
    else if (/^ALTER\s+TABLE\s+(?:ONLY\s+)?\S+\s+(?:ENABLE|DISABLE)\s+(?:(?:REPLICA|ALWAYS)\s+)?TRIGGER\s/i.test(text)) triggerStates.push(text);
    else if ((match = new RegExp(`^(CREATE (?:UNIQUE )?INDEX )(${NAME})( ON (?:ONLY )?(${QUALIFIED}) [\\s\\S]*);$`).exec(item.text))) indexes.push({ head: utf8(match[1]), name: unquote(utf8(match[2])), tail: utf8(match[3]), table: utf8(match[4]) });
    else if ((match = new RegExp(`^ALTER TABLE (?:ONLY )?(${QUALIFIED})\\s+ADD CONSTRAINT (${NAME}) ([\\s\\S]+);$`).exec(item.text))) constraints.push({ table: utf8(match[1]), name: unquote(utf8(match[2])), definition: utf8(match[3]) });
    else if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\s|\sADD\s+CONSTRAINT\s|^CREATE\s+(?:AGGREGATE|DOMAIN|RULE|EVENT\s+TRIGGER)\s/i.test(text)) refuse('The dump holds a definition this restore cannot check afterwards; nothing was sent to the target.');
  }

  if (schemaStatements.length !== 1) refuse(`The dump should hold exactly one top-level "CREATE SCHEMA public" statement and holds ${schemaStatements.length}; nothing was sent to the target.`);
  const [schema] = schemaStatements;
  if (schema.text !== 'CREATE SCHEMA public;' || !(schema.start > dumpEnds[0] && schema.start < dumpEnds[1])) refuse('"CREATE SCHEMA public" is not where, or not in the form, pg_dump writes it; nothing was sent to the target.');

  if (!created.length) refuse('The dump creates no table; nothing was sent to the target.');
  const expected = new Map();
  for (const table of AUTH_TABLES) {
    if (!copies.has(table)) refuse(`The dump has no data section, so no row count, for ${table}; nothing was sent to the target.`);
    expected.set(table, copies.get(table));
  }
  for (const table of created) {
    if (expected.has(table)) refuse(`The dump creates ${table} twice; nothing was sent to the target.`);
    if (!copies.has(table) && !excludedData.includes(table)) refuse(`The dump has no data section, so no row count, for ${table}; nothing was sent to the target.`);
    expected.set(table, copies.get(table) ?? 0);
  }
  for (const table of copies.keys()) if (!expected.has(table)) refuse(`The dump holds data for ${table} but does not create it; nothing was sent to the target.`);

  // The only two kinds of change to what is loaded: the one omitted statement, and each default-privilege statement made
  // conditional on the right to run it.
  const changes = [{ item: schema, replacement: '-- restore: the existing schema public is kept' }, ...defaults.map((entry) => ({ item: entry.item, replacement: defaultPrivilegeSql(entry, defaults) }))]
    .sort((a, b) => a.item.start - b.item.start);
  const pieces = []; let from = 0;
  for (const { item, replacement } of changes) { pieces.push(plaintext.subarray(from, item.start), Buffer.from(replacement, 'utf8')); from = item.end; }
  pieces.push(plaintext.subarray(from));
  return { dump: Buffer.concat(pieces), expected, grants: grants.map(utf8), rls, forced, policies, routines, triggers, triggerStates, indexes, constraints, defaults, publicSchema };
}

// ---------------------------------------------------------------------------------------------------------------------
// The target.

/** Counts of everything that must be absent (or, for `missing_roles`, present) before a restore. Each must be zero. */
export const TARGET_CHECKS = {
  private_schema: "select count(*) from pg_catalog.pg_namespace where nspname = 'private'",
  public_routines: "select count(*) from pg_catalog.pg_proc where pronamespace = 'public'::pg_catalog.regnamespace",
  public_types: "select count(*) from pg_catalog.pg_type where typnamespace = 'public'::pg_catalog.regnamespace",
  public_other: "select (select count(*) from pg_catalog.pg_class where relnamespace = 'public'::pg_catalog.regnamespace) + (select count(*) from pg_catalog.pg_operator where oprnamespace = 'public'::pg_catalog.regnamespace) + (select count(*) from pg_catalog.pg_collation where collnamespace = 'public'::pg_catalog.regnamespace) + (select count(*) from pg_catalog.pg_conversion where connamespace = 'public'::pg_catalog.regnamespace) + (select count(*) from pg_catalog.pg_ts_config where cfgnamespace = 'public'::pg_catalog.regnamespace) + (select count(*) from pg_catalog.pg_ts_dict where dictnamespace = 'public'::pg_catalog.regnamespace)",
  misplaced_extensions: "select count(*) from pg_catalog.pg_extension e join pg_catalog.pg_namespace n on n.oid = e.extnamespace where e.extname in ('pgcrypto', 'citext', 'pg_trgm') and n.nspname <> 'extensions'",
  global_default_privileges: 'select count(*) from pg_catalog.pg_default_acl d join pg_catalog.pg_roles r on r.oid = d.defaclrole where r.rolname = current_user and d.defaclnamespace = 0',
  missing_roles: "select 3 - count(*) from pg_catalog.pg_roles where rolname in ('anon', 'authenticated', 'service_role')",
  // Roles are not in the backup, so they cannot be compared with the source; these are the properties that must never hold.
  unsafe_api_roles: "select count(*) from pg_catalog.pg_roles r where (r.rolname in ('anon', 'authenticated') and (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication or exists (select 1 from pg_catalog.pg_roles o where o.oid <> r.oid and (o.rolsuper or o.rolbypassrls or o.rolname in ('postgres', 'service_role')) and pg_catalog.pg_has_role(r.oid, o.oid, 'MEMBER')))) or (r.rolname = 'service_role' and (r.rolsuper or r.rolcreaterole))",
};
const TARGET_PROBLEMS = {
  private_schema: 'a schema "private" already exists',
  public_routines: 'schema public already holds functions or procedures',
  public_types: 'schema public already holds types',
  public_other: 'schema public already holds other objects',
  misplaced_extensions: 'pgcrypto, citext or pg_trgm is installed outside the "extensions" schema',
  global_default_privileges: 'the restoring role has global default privileges',
  missing_roles: 'the roles anon, authenticated and service_role do not all exist',
  unsafe_api_roles: 'anon, authenticated or service_role has powers or memberships it must not have',
};
export const TARGET_SQL = Object.entries(TARGET_CHECKS).map(([key, query]) => `'${key}', (${query})`).join(', ');

/** Every check must have answered with zero; a missing or unreadable answer refuses too. */
export function targetProblems(state) {
  return Object.entries(TARGET_PROBLEMS).filter(([key]) => state?.[key] !== 0).map(([key, problem]) => (Number.isInteger(state?.[key]) ? problem : `no answer to the check "${key}"`));
}

// ---------------------------------------------------------------------------------------------------------------------
// The SQL around the dump. Errors use their own codes because the tool shows nothing but the code (row data could be secret).

export const CHECK_FAILURES = {
  CPR01: 'A table is missing, unexpected, or does not hold the number of rows the backup holds.',
  CPR02: 'Privileges or object ownership differ from what the backup grants.',
  CPR03: 'Row-level security or its policies differ from the backup.',
  CPR04: 'The target is not empty enough to restore into.',
  CPR05: 'The target\'s default privileges could not be made neutral.',
  CPR06: 'Default privileges differ from the backup\'s, and the restoring role may not set them.',
  CPR07: 'A function, trigger, index or constraint differs from the backup\'s definition.',
};
const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
const block = (body) => `do $restore_guard$\n${body}\n$restore_guard$;\n`;
const fail = (code) => `raise exception using errcode = '${code}';`;
const SCHEMAS = "('public', 'private')";
const text = (value) => (value === null ? 'null::text' : literal(value));
const values = (rows, empty) => (rows.length ? `(values ${rows.map((row) => `(${row.join(', ')})`).join(', ')})` : `(select ${empty} where false)`);

/** (role, schema, kind, grantee, privilege, grantable) rows that the dump's statements ask for; ALL is expanded by the server. */
function wantedDefaults(entries) {
  const rows = entries.flatMap((entry) => entry.privileges.map((privilege) => [literal(entry.role), literal(entry.schema), literal(entry.kind), text(entry.grantee), literal(privilege), String(entry.grantable)]));
  return `select w.role, w.nsp, w.kind, w.grantee, p.privilege, w.grantable
    from ${values(rows, "null::text, null::text, null::text, null::text, null::text, null::boolean")} as w(role, nsp, kind, grantee, privilege, grantable)
    cross join lateral (
      select w.privilege where w.privilege <> 'ALL'
      union all select a.privilege_type from pg_catalog.pg_roles r cross join lateral pg_catalog.aclexplode(pg_catalog.acldefault((case w.kind when 'S' then 's' else w.kind end)::"char", r.oid)) a where w.privilege = 'ALL' and r.rolname = w.role and a.grantee = r.oid
    ) p
    where w.grantee is distinct from w.role`;
}
/** The same shape, as the database holds it. A role's grants to itself change nothing and are left out on both sides. */
const HELD_DEFAULTS = `select o.rolname::text as role, n.nspname::text as nsp, d.defaclobjtype::text as kind, g.rolname::text as grantee, a.privilege_type as privilege, a.is_grantable as grantable
    from pg_catalog.pg_default_acl d join pg_catalog.pg_roles o on o.oid = d.defaclrole join pg_catalog.pg_namespace n on n.oid = d.defaclnamespace
    cross join lateral pg_catalog.aclexplode(d.defaclacl) a left join pg_catalog.pg_roles g on g.oid = a.grantee
    where n.nspname in ${SCHEMAS} and a.grantee <> d.defaclrole`;
const differ = (a, b) => `exists ((select * from (${a}) x except select * from (${b}) y) union all (select * from (${b}) y except select * from (${a}) x))`;

/**
 * One statement of the dump, made conditional. Where the restoring role may change that role's defaults it runs unchanged.
 * Otherwise it is left out only if the target already holds exactly what the dump asks for that role, schema and object type.
 */
function defaultPrivilegeSql(entry, all) {
  const group = all.filter((other) => other.role === entry.role && other.schema === entry.schema && other.kind === entry.kind);
  const narrowed = (source) => `select * from (${source}) s where s.role = ${literal(entry.role)} and s.nsp = ${literal(entry.schema)} and s.kind = ${literal(entry.kind)}`;
  return block(`begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = ${literal(entry.role)} and pg_catalog.pg_has_role(current_user, oid, 'USAGE')) then
    execute ${literal(entry.statement)};
  elsif ${differ(narrowed(wantedDefaults(group)), narrowed(HELD_DEFAULTS))} then
    raise exception using errcode = 'CPR06';
  end if;
end`).trimEnd();
}

/** Runs first, in the restore transaction: re-checks the target, neutralises default privileges and proves that it worked. */
export function preambleSql() {
  const checks = Object.values(TARGET_CHECKS).map((query) => `  if (${query}) <> 0 then ${fail('CPR04')} end if;`).join('\n');
  // Only what exists is revoked, only from the roles the Data API uses (and PUBLIC). Any other grantee is refused, not guessed at.
  // The privileges the source is meant to have, service_role's included, come back with the dump's own GRANT statements and
  // its ALTER DEFAULT PRIVILEGES statements.
  return `${block(`begin\n${checks}\nend`)}${block(`declare
  entry record;
begin
  for entry in
    select distinct d.defaclobjtype as kind, a.grantee, r.rolname as name
    from pg_catalog.pg_default_acl d
    cross join lateral pg_catalog.aclexplode(d.defaclacl) a
    left join pg_catalog.pg_roles r on r.oid = a.grantee
    where d.defaclnamespace = 'public'::pg_catalog.regnamespace
      and d.defaclrole = (select oid from pg_catalog.pg_roles where rolname = current_user)
      and a.grantee <> d.defaclrole
  loop
    if entry.grantee <> 0 and entry.name not in ('anon', 'authenticated', 'service_role') then ${fail('CPR05')} end if;
    execute pg_catalog.format('alter default privileges in schema public revoke all on %s from %s',
      case entry.kind when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' when 'T' then 'types' end,
      case when entry.grantee = 0 then 'public' else pg_catalog.quote_ident(entry.name) end);
  end loop;
end`)}create table public.commonplace_restore_probe (id integer);
create sequence public.commonplace_restore_probe_seq;
create function public.commonplace_restore_probe_fn() returns integer language sql as 'select 1';
${block(`begin
  if exists (
    select 1 from (
      select relowner as owner, case relkind when 'S' then 's' else 'r' end::"char" as kind, relacl as acl from pg_catalog.pg_class
        where oid in ('public.commonplace_restore_probe'::pg_catalog.regclass, 'public.commonplace_restore_probe_seq'::pg_catalog.regclass)
      union all select proowner, 'f'::"char", proacl from pg_catalog.pg_proc where oid = 'public.commonplace_restore_probe_fn()'::pg_catalog.regprocedure
    ) o
    where exists (
      (select grantee, privilege_type from pg_catalog.aclexplode(coalesce(o.acl, pg_catalog.acldefault(o.kind, o.owner)))
        except select grantee, privilege_type from pg_catalog.aclexplode(pg_catalog.acldefault(o.kind, o.owner)))
      union all
      (select grantee, privilege_type from pg_catalog.aclexplode(pg_catalog.acldefault(o.kind, o.owner))
        except select grantee, privilege_type from pg_catalog.aclexplode(coalesce(o.acl, pg_catalog.acldefault(o.kind, o.owner))))
    )
  ) then ${fail('CPR05')} end if;
end`)}drop function public.commonplace_restore_probe_fn();
drop sequence public.commonplace_restore_probe_seq;
drop table public.commonplace_restore_probe;
`;
}

/** Every privilege held on every object of the two schemas, as (object, grantee, privilege, grantable). */
const PRIVILEGES = `
  select 'relation ' || c.oid::pg_catalog.regclass::text as object, a.grantee, a.privilege_type, a.is_grantable
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    cross join lateral pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault(case c.relkind when 'S' then 's' else 'r' end::"char", c.relowner))) a
    where n.nspname in ${SCHEMAS} and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
  union all select 'column ' || c.oid::pg_catalog.regclass::text || ' ' || t.attname, a.grantee, a.privilege_type, a.is_grantable
    from pg_catalog.pg_attribute t join pg_catalog.pg_class c on c.oid = t.attrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    cross join lateral pg_catalog.aclexplode(t.attacl) a where n.nspname in ${SCHEMAS} and t.attacl is not null
  union all select 'routine ' || p.oid::pg_catalog.regprocedure::text, a.grantee, a.privilege_type, a.is_grantable
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    cross join lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f'::"char", p.proowner))) a where n.nspname in ${SCHEMAS}
  union all select 'type ' || y.oid::pg_catalog.regtype::text, a.grantee, a.privilege_type, a.is_grantable
    from pg_catalog.pg_type y join pg_catalog.pg_namespace n on n.oid = y.typnamespace
    cross join lateral pg_catalog.aclexplode(coalesce(y.typacl, pg_catalog.acldefault('T'::"char", y.typowner))) a where n.nspname in ${SCHEMAS} and y.typtype in ('e', 'd')
  union all select 'schema private', a.grantee, a.privilege_type, a.is_grantable
    from pg_catalog.pg_namespace n cross join lateral pg_catalog.aclexplode(coalesce(n.nspacl, pg_catalog.acldefault('n'::"char", n.nspowner))) a where n.nspname = 'private'`;

const ROUTINES = `select p.oid::pg_catalog.regprocedure::text as routine, pg_catalog.pg_get_functiondef(p.oid) as definition
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname in ${SCHEMAS}`;
const POLICIES = `select schemaname::text, tablename::text, policyname::text, permissive, roles::text, cmd, qual, with_check from pg_catalog.pg_policies where schemaname in ${SCHEMAS}`;
const TRIGGERS = `select t.tgrelid::pg_catalog.regclass::text as tbl, t.tgname::text as name, pg_catalog.pg_get_triggerdef(t.oid) as definition, t.tgenabled::text as enabled
    from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SCHEMAS} and not t.tgisinternal`;

/** Runs after the dump, before the commit. `marker` is printed only if every check passed. */
export function validationSql(plan, marker) {
  const tables = [...plan.expected];
  const own = tables.filter(([table]) => ownTable(table));
  const counts = tables.map(([table, rows]) => `  if pg_catalog.to_regclass(${literal(table)}) is null then ${fail('CPR01')} end if;\n  if (select pg_catalog.count(*) from ${table}) <> ${Number(rows)} then ${fail('CPR01')} end if;`).join('\n');
  const regclass = (table) => `${literal(table)}::pg_catalog.regclass`;
  const secured = own.map(([table]) => `  if (select (relrowsecurity, relforcerowsecurity) is distinct from (${plan.rls.includes(table)}, ${plan.forced.includes(table)}) from pg_catalog.pg_class where oid = ${regclass(table)}) then ${fail('CPR03')} end if;`).join('\n');
  const policies = plan.policies.map((policy) => `  if not exists (select 1 from pg_catalog.pg_policy where polrelid = ${regclass(policy.table)} and polname = ${literal(policy.name)}) then ${fail('CPR03')} end if;`).join('\n');
  const allPolicies = `select pg_catalog.count(*) from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SCHEMAS}`;
  const publicChanges = plan.publicSchema.flatMap((change) => (change.privileges.includes('ALL') ? ['USAGE', 'CREATE'] : change.privileges).map((privilege) => {
    const grantee = change.role === null ? '0::oid' : `(select oid from pg_catalog.pg_roles where rolname = ${literal(change.role)})`;
    const row = `grantee = ${grantee} and privilege = ${literal(privilege)}`;
    return change.grant
      ? `delete from pg_temp.commonplace_public where ${row};\ninsert into pg_temp.commonplace_public values (${grantee}, ${literal(privilege)}, ${change.grantable});`
      : `delete from pg_temp.commonplace_public where ${row};`;
  })).join('\n');
  const constraintRows = plan.constraints.map((constraint) => [literal(constraint.table), literal(constraint.name), literal(constraint.definition)]);
  const indexChecks = plan.indexes.map((index, number) => {
    const copy = `cp_check_index_${number}`;
    const schema = index.table.slice(0, index.table.indexOf('.'));
    const quoted = (name) => `pg_catalog.quote_ident(${literal(name)})`;
    return `${index.head}${copy}${index.tail};
${block(`begin
  if (select pg_catalog.replace(pg_catalog.pg_get_indexdef(pg_catalog.to_regclass(${literal(`${schema}.${copy}`)})), ' INDEX ${copy} ', ' INDEX ' || ${quoted(index.name)} || ' '))
    is distinct from pg_catalog.pg_get_indexdef(pg_catalog.to_regclass(${literal(schema)} || '.' || ${quoted(index.name)}))
  then ${fail('CPR07')} end if;
end`)}drop index ${schema}.${copy};`;
  }).join('\n');

  return `
${block(`begin
${counts}
  if (select pg_catalog.count(*) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SCHEMAS} and c.relkind in ('r', 'p')) <> ${own.length} then ${fail('CPR01')} end if;
end`)}${block(`begin
${secured}
${policies}
  if (${allPolicies}) <> ${plan.policies.length} then ${fail('CPR03')} end if;
end`)}${block(`declare
  me oid := (select oid from pg_catalog.pg_roles where rolname = current_user);
begin
  if exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SCHEMAS} and c.relowner <> me)
    or exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname in ${SCHEMAS} and p.proowner <> me)
  then ${fail('CPR02')} end if;
end`)}
select pg_catalog.set_config('search_path', '', true);
-- Schema public existed before: it must hold what it was created with, changed only as the backup changes it.
create temporary table commonplace_public (grantee oid, privilege text, grantable boolean) on commit drop;
insert into pg_temp.commonplace_public
  select a.grantee, a.privilege_type, a.is_grantable from pg_catalog.pg_namespace n
  left join pg_catalog.pg_init_privs i on i.objoid = n.oid and i.classoid = 'pg_catalog.pg_namespace'::pg_catalog.regclass
  cross join lateral pg_catalog.aclexplode(coalesce(i.initprivs, pg_catalog.acldefault('n'::"char", n.nspowner))) a where n.nspname = 'public';
${publicChanges}
${block(`begin
  if ${differ(
    "select p.grantee, p.privilege, p.grantable from pg_temp.commonplace_public p, pg_catalog.pg_namespace n where n.nspname = 'public' and p.grantee <> n.nspowner",
    "select a.grantee, a.privilege_type, a.is_grantable from pg_catalog.pg_namespace n cross join lateral pg_catalog.aclexplode(coalesce(n.nspacl, pg_catalog.acldefault('n'::\"char\", n.nspowner))) a where n.nspname = 'public' and a.grantee <> n.nspowner",
  )} then ${fail('CPR02')} end if;
  if ${differ(wantedDefaults(plan.defaults), HELD_DEFAULTS)} then ${fail('CPR06')} end if;
end`)}
-- Constraints, compared with the text the source wrote for them.
${block(`begin
  if ${differ(
    `select pg_catalog.to_regclass(w.tbl)::oid, w.name, w.definition from ${values(constraintRows, 'null::text, null::text, null::text')} as w(tbl, name, definition)`,
    `select k.conrelid, k.conname::text, pg_catalog.pg_get_constraintdef(k.oid) from pg_catalog.pg_constraint k join pg_catalog.pg_namespace n on n.oid = k.connamespace where n.nspname in ${SCHEMAS} and k.conrelid <> 0 and k.contype in ('c', 'f', 'p', 'u', 'x')`,
  )} then ${fail('CPR07')} end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_index i join pg_catalog.pg_class c on c.oid = i.indexrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ${SCHEMAS} and not exists (select 1 from pg_catalog.pg_constraint k where k.conindid = i.indexrelid and k.conrelid = i.indrelid)) <> ${plan.indexes.length}
    or exists (select 1 from pg_catalog.pg_index i join pg_catalog.pg_class c on c.oid = i.indexrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SCHEMAS} and not i.indisvalid)
  then ${fail('CPR07')} end if;
end`)}
-- Indexes, functions, policies and triggers: each is built again from the backup's own statement and compared by PostgreSQL's
-- own description of it. The rebuilding only serves the comparison and is undone.
savepoint commonplace_definitions;
${indexChecks}
create temporary table commonplace_routines on commit drop as ${ROUTINES};
${plan.routines.join('\n')}
${block(`begin
  if (select pg_catalog.count(*) from pg_temp.commonplace_routines) <> ${plan.routines.length} or ${differ('select * from pg_temp.commonplace_routines', ROUTINES)} then ${fail('CPR07')} end if;
end`)}create temporary table commonplace_policies on commit drop as ${POLICIES};
${block(`declare item record;
begin
  for item in select p.polname, p.polrelid::pg_catalog.regclass::text as tbl from pg_catalog.pg_policy p join pg_catalog.pg_class c on c.oid = p.polrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SCHEMAS} loop
    execute pg_catalog.format('drop policy %I on %s', item.polname, item.tbl);
  end loop;
end`)}${plan.policies.map((policy) => policy.statement).join('\n')}
${block(`begin
  if ${differ('select * from pg_temp.commonplace_policies', POLICIES)} then ${fail('CPR03')} end if;
end`)}create temporary table commonplace_triggers on commit drop as ${TRIGGERS};
${block(`declare item record;
begin
  for item in select t.tgname, t.tgrelid::pg_catalog.regclass::text as tbl from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ${SCHEMAS} and not t.tgisinternal loop
    execute pg_catalog.format('drop trigger %I on %s', item.tgname, item.tbl);
  end loop;
end`)}${[...plan.triggers, ...plan.triggerStates].join('\n')}
${block(`begin
  if ${differ('select * from pg_temp.commonplace_triggers', TRIGGERS)} then ${fail('CPR07')} end if;
end`)}rollback to savepoint commonplace_definitions;
release savepoint commonplace_definitions;
-- The privileges as restored are compared with PostgreSQL's built-in defaults plus the backup's own GRANT and REVOKE statements,
-- applied by PostgreSQL itself. The second state is only built to be compared; the savepoint undoes it.
create temporary table commonplace_restored on commit drop as ${PRIVILEGES};
savepoint commonplace_privileges;
${block(`declare
  holder record;
  item record;
begin
  for holder in
    select distinct case when g.grantee = 0 then 'public' else pg_catalog.quote_ident(r.rolname) end as name
    from (select grantee from pg_temp.commonplace_restored union all select 0 union all select oid from pg_catalog.pg_roles where rolname in ('anon', 'authenticated', 'service_role')) g
    left join pg_catalog.pg_roles r on r.oid = g.grantee
    where g.grantee = 0 or r.rolname <> current_user
  loop
    execute pg_catalog.format('revoke all on all tables in schema public, private from %s', holder.name);
    execute pg_catalog.format('revoke all on all sequences in schema public, private from %s', holder.name);
    execute pg_catalog.format('revoke all on all routines in schema public, private from %s', holder.name);
    execute pg_catalog.format('revoke all on schema private from %s', holder.name);
    for item in select y.oid::pg_catalog.regtype::text as name from pg_catalog.pg_type y join pg_catalog.pg_namespace n on n.oid = y.typnamespace where n.nspname in ${SCHEMAS} and y.typtype in ('e', 'd') loop
      execute pg_catalog.format('revoke all on type %s from %s', item.name, holder.name);
    end loop;
  end loop;
  grant execute on all routines in schema public, private to public;
  for item in select y.oid::pg_catalog.regtype::text as name from pg_catalog.pg_type y join pg_catalog.pg_namespace n on n.oid = y.typnamespace where n.nspname in ${SCHEMAS} and y.typtype in ('e', 'd') loop
    execute pg_catalog.format('grant usage on type %s to public', item.name);
  end loop;
end`)}${plan.grants.join('\n')}
${block(`begin
  if exists ((select * from pg_temp.commonplace_restored except select * from (${PRIVILEGES}) now_held)
    union all (select * from (${PRIVILEGES}) now_held except select * from pg_temp.commonplace_restored))
  then ${fail('CPR02')} end if;
end`)}rollback to savepoint commonplace_privileges;
release savepoint commonplace_privileges;
select ${literal(marker)};
`;
}
