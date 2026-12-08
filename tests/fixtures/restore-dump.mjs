// A synthetic dump in the shape pg_dump 17 writes with `-n public -n private`. Everything in it is made up.
import { Buffer } from 'node:buffer';

const copy = (table, columns, rows) => `COPY ${table} (${columns}) FROM stdin;\n${rows.map((row) => `${row}\n`).join('')}\\.\n`;
const USER = '10000000-0000-4000-8000-000000000001';

export const ACCOUNTS = [
  '-- COMMONPLACE-MANIFEST {}',
  '\\restrict synthetickey1',
  'SET statement_timeout = 0;',
  "SELECT pg_catalog.set_config('search_path', '', false);",
  copy('auth.users', 'id, email', [`${USER}\tadmin@example.test`]),
  copy('auth.identities', 'id', ['one']),
  copy('auth.mfa_factors', 'id', []),
  '-- PostgreSQL database dump complete',
  '\\unrestrict synthetickey1',
].join('\n');

const TABLES = ['public.excerpts', 'public.recycled_links', 'public.excerpt_search', 'public.admin_sessions', 'private.schema_migrations'];

export const CONTENT = [
  '\\restrict synthetickey2',
  'SET statement_timeout = 0;',
  "SELECT pg_catalog.set_config('search_path', '', false);",
  'SET row_security = off;',
  'CREATE SCHEMA private;',
  '',
  '--\n-- Name: public; Type: SCHEMA\n--',
  'CREATE SCHEMA public;',
  "CREATE TYPE public.status AS ENUM (\n    'draft',\n    'published'\n);",
  "CREATE FUNCTION private.is_admin() RETURNS boolean\n    LANGUAGE sql STABLE SECURITY DEFINER\n    SET search_path TO ''\n    AS $$ select false $$;",
  // Text that only looks like statements, inside a function body.
  "CREATE FUNCTION public.looks_like_sql() RETURNS text\n    LANGUAGE sql\n    AS $_$ select $q$\nCREATE SCHEMA public;\nCOMMIT;\n$q$::text $_$;",
  "CREATE FUNCTION public.admin_only() RETURNS integer\n    LANGUAGE sql SECURITY DEFINER\n    AS $$ select 1 $$;",
  'CREATE TABLE public.excerpts (\n    id integer NOT NULL,\n    body text,\n    state public.status\n);',
  'CREATE TABLE public.recycled_links (\n    id integer\n);',
  'CREATE TABLE public.excerpt_search (\n    id integer,\n    names text\n);',
  'CREATE TABLE public.admin_sessions (\n    id integer\n);',
  'CREATE TABLE private.schema_migrations (\n    version text\n);',
  'CREATE SEQUENCE public.numbers\n    START WITH 1;',
  // ...and inside data.
  copy('public.excerpts', 'id, body, state', ['1\tCREATE SCHEMA public;\tdraft', "2\t'; COMMIT; -- $$\tpublished", '3\ttwo\\nlines\tdraft']),
  copy('public.recycled_links', 'id', ['1', '2']),
  copy('public.excerpt_search', 'id, names', ['1\tcafé']),
  copy('private.schema_migrations', 'version', ['20261129030100', '20261207100110']),
  "SELECT pg_catalog.setval('public.numbers', 5, true);",
  ...TABLES.filter((table) => table.startsWith('public.')).map((table) => `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`),
  'CREATE POLICY "excerpts read" ON public.excerpts FOR SELECT TO anon, authenticated USING (true);',
  'GRANT USAGE ON SCHEMA public TO anon;',
  'GRANT USAGE ON SCHEMA public TO authenticated;',
  'GRANT USAGE ON SCHEMA public TO service_role;',
  'GRANT USAGE ON SCHEMA private TO authenticated;',
  'REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC;',
  'GRANT ALL ON FUNCTION private.is_admin() TO authenticated;',
  'REVOKE ALL ON FUNCTION public.admin_only() FROM PUBLIC;',
  'GRANT ALL ON FUNCTION public.admin_only() TO authenticated;',
  'GRANT ALL ON FUNCTION public.admin_only() TO service_role;',
  'GRANT SELECT ON TABLE public.excerpts TO anon;',
  'GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.excerpts TO authenticated;',
  'GRANT ALL ON TABLE public.excerpts TO service_role;',
  'GRANT ALL ON TABLE public.recycled_links TO service_role;',
  'GRANT SELECT(id) ON TABLE public.excerpt_search TO anon;',
  'GRANT ALL ON TABLE public.admin_sessions TO service_role;',
  'GRANT SELECT,USAGE ON SEQUENCE public.numbers TO service_role;',
  'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;',
  '-- PostgreSQL database dump complete',
  '\\unrestrict synthetickey2',
  '',
].join('\n');

export const dumpText = (content = CONTENT, accounts = ACCOUNTS) => `${accounts}\n${content}`;
export const dumpBuffer = (content, accounts) => Buffer.from(dumpText(content, accounts), 'utf8');
export const NO_DATA = ['public.admin_sessions', 'public.abuse_limits'];
