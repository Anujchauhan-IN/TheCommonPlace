import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { applyBulkAction, describeBulk } from '../src/server/bulk-actions';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const OP = '10000000-0000-4000-8000-0000000000b1';
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const form = (items: string[], extra: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ admin_id: ADMIN, operation_id: OP, ...extra })) data.set(key, value);
  for (const item of items) data.append('item', item);
  return data;
};
const client = (rpc: ReturnType<typeof vi.fn>) => ({ rpc }) as unknown as SupabaseClient<Database>;
const replying = (data: unknown) => vi.fn(() => Promise.resolve({ data, error: null }));
const read = (path: string) => readFileSync(path, 'utf8');
const migration = read('supabase/migrations/20261207100110_independent_deletion.sql');

describe('independent batch processing', () => {
  it('reports each record on its own: some processed, some skipped with a reason', async () => {
    const reply = {
      processed: [{ type: 'author', id: id(1), label: 'Ada' }, { type: 'topic', id: id(2), label: 'Time' }],
      skipped: [{ type: 'book', id: id(3), label: 'A Book', code: '40001', reason: 'It changed, or was already handled, since the page loaded.' }],
      repeated: false,
    };
    const rpc = replying(reply);
    const result = await applyBulkAction(client(rpc), form([`author:${id(1)}:1::`, `topic:${id(2)}:1::`, `book:${id(3)}:1::`]), ADMIN, 'recycle');
    expect(result).toEqual({ ok: true, count: 2, processed: reply.processed, skipped: [{ type: 'book', id: id(3), label: 'A Book', reason: reply.skipped[0]?.reason }], repeated: false });
    if (!result.ok) throw new Error('unreachable');
    expect(describeBulk('recycle', result)).toEqual({
      text: '2 records moved to the recycle bin. 1 record skipped. Book “A Book”: It changed, or was already handled, since the page loaded.',
      failed: false,
    });
  });

  it('says plainly when nothing could be processed, and never claims a deletion that did not happen', async () => {
    const reply = { processed: [], skipped: [{ type: 'topic', id: id(1), label: 'Time', reason: 'It is not in the recycle bin.' }], repeated: false };
    const result = await applyBulkAction(client(replying(reply)), form([`topic:${id(1)}:1::`], { confirmed: 'yes', confirmation: 'DELETE' }), ADMIN, 'purge');
    if (!result.ok) throw new Error('unreachable');
    const summary = describeBulk('purge', result);
    expect(summary.failed).toBe(true);
    expect(summary.text).toBe('No records were deleted permanently. 1 record skipped. Topic “Time”: It is not in the recycle bin.');
  });

  it('describes a restoration without implying anything was published', async () => {
    const reply = { processed: [{ type: 'excerpt', id: id(1), label: 'A passage' }], skipped: [], repeated: true };
    const result = await applyBulkAction(client(replying(reply)), form([`excerpt:${id(1)}:2::`]), ADMIN, 'restore');
    if (!result.ok) throw new Error('unreachable');
    expect(result.repeated).toBe(true);
    expect(describeBulk('restore', result).text).toBe('1 record restored. Nothing was published.');
  });

  it('still understands a database that has not been migrated and answers with a number', async () => {
    const result = await applyBulkAction(client(replying(2)), form([`topic:${id(1)}:1::`, `topic:${id(2)}:1::`]), ADMIN, 'recycle');
    expect(result).toMatchObject({ ok: true, count: 2, skipped: [] });
  });

  it('ignores malformed outcomes instead of trusting them', async () => {
    const reply = { processed: [{ type: 'widget', id: id(1) }, { id: 5 }, null, { type: 'topic', id: id(2) }], skipped: 'nope' };
    const result = await applyBulkAction(client(replying(reply)), form([`topic:${id(2)}:1::`]), ADMIN, 'recycle');
    expect(result).toMatchObject({ ok: true, count: 1, processed: [{ type: 'topic', id: id(2), label: 'Untitled' }], skipped: [] });
  });

  it('accepts editions for recycling and needs no confirmation for reversible actions', async () => {
    const rpc = replying({ processed: [], skipped: [], repeated: false });
    expect((await applyBulkAction(client(rpc), form([`edition:${id(1)}:1::`]), ADMIN, 'recycle')).ok).toBe(true);
    expect((await applyBulkAction(client(rpc), form([`edition:${id(1)}:1::`]), ADMIN, 'restore')).ok).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('asks for confirmation, and the typed word, only for permanent deletion', async () => {
    const rpc = replying({ processed: [], skipped: [], repeated: false });
    for (const extra of [{}, { confirmed: 'yes' }, { confirmed: 'yes', confirmation: 'delete' }, { confirmation: 'DELETE' }]) {
      expect((await applyBulkAction(client(rpc), form([`topic:${id(1)}:1::`], extra), ADMIN, 'purge')).ok).toBe(false);
    }
    expect(rpc).not.toHaveBeenCalled();
    expect((await applyBulkAction(client(rpc), form([`topic:${id(1)}:1::`], { confirmed: 'yes', confirmation: 'DELETE' }), ADMIN, 'purge')).ok).toBe(true);
  });

  it('refuses another administrator, duplicates and anything over the limit before any database call', async () => {
    const rpc = replying({});
    const one = `topic:${id(1)}:1::`;
    for (const data of [form([one], { admin_id: OP }), form([one, one]), form([`topic:${id(1)}:0::`]), form(Array.from({ length: 101 }, (_, n) => `topic:${id(n)}:1::`))]) {
      expect((await applyBulkAction(client(rpc), data, ADMIN, 'recycle')).ok).toBe(false);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not leak database errors', async () => {
    const rpc = vi.fn(() => Promise.resolve({ data: null, error: { code: 'XX000', message: 'secret internals at db.example', details: 'secret' } }));
    const result = await applyBulkAction(client(rpc), form([`topic:${id(1)}:1::`]), ADMIN, 'recycle');
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});

describe('the independent-deletion migration', () => {
  it('releases references instead of restricting them, and cascades only link rows', () => {
    for (const name of ['editions_book_id_fkey', 'excerpts_author_id_fkey', 'excerpts_book_id_fkey']) {
      expect(migration).toMatch(new RegExp(`add constraint ${name} foreign key \\([a-z_]+\\) references public\\.[a-z]+\\(id\\) on delete set null;`));
    }
    expect(migration).toContain('references public.editions(id, book_id) on delete set null (edition_id)');
    for (const name of ['book_authors_author_id_fkey', 'excerpt_topics_topic_id_fkey', 'homepage_selections_excerpt_id_fkey', 'homepage_selections_author_id_fkey', 'homepage_selections_book_id_fkey', 'homepage_selections_topic_id_fkey']) {
      expect(migration).toMatch(new RegExp(`add constraint ${name} foreign key \\([a-z_]+\\) references public\\.[a-z_]+\\(id\\) on delete cascade;`));
    }
    // No content record is ever the target of a cascade: the cascades above are all on rows that only join records.
    const cascades = [...migration.matchAll(/add constraint (\w+) foreign key[^;]*on delete cascade/g)].map((match) => match[1]);
    expect(cascades.sort()).toEqual(['book_authors_author_id_fkey', 'excerpt_topics_topic_id_fkey', 'homepage_selections_author_id_fkey', 'homepage_selections_book_id_fkey', 'homepage_selections_excerpt_id_fkey', 'homepage_selections_topic_id_fkey']);
    expect(migration).not.toMatch(/on delete restrict/i);
    expect(migration).toContain('alter table public.editions alter column book_id drop not null;');
  });

  it('is forward-only, changes no existing row and does not touch earlier migrations', () => {
    expect(migration).not.toMatch(/\binsert into public\.(authors|books|editions|topics|excerpts)\b/i);
    expect(migration).not.toMatch(/\btruncate\b|\bdrop table\b|\bdrop column\b/i);
    // The only deletes of content are in the single permanent-deletion function, behind its recycled-state and revision checks.
    const purge = migration.slice(migration.indexOf('create or replace function public.admin_purge_recycled'), migration.indexOf('-- 7. Bulk actions'));
    const outside = migration.replace(purge, '');
    expect(outside).not.toMatch(/delete from public\.(authors|books|editions|topics|excerpts)\b/i);
    expect(purge).toContain("raise exception 'only a recycled record can be deleted' using errcode='55000'");
    expect(purge).toContain("raise exception 'stale revision' using errcode='40001'");
    expect(purge).not.toContain('has dependencies');
  });

  it('keeps administrator authorization, AAL2 policies and denies anonymous callers', () => {
    expect(migration).toContain('enable row level security');
    expect(migration).toContain('using (private.is_admin_authorized()) with check (private.is_admin_authorized())');
    expect(migration).toContain('revoke all on public.recycled_links from public, anon, authenticated;');
    for (const fn of ['admin_bulk_recycle(jsonb,uuid)', 'admin_bulk_restore(jsonb,uuid)', 'admin_bulk_purge(jsonb,text,uuid)']) {
      expect(migration).toContain(`revoke all on function public.${fn} from public, anon;`);
      expect(migration).toContain(`grant execute on function public.${fn}`.slice(0, 40));
    }
    expect(migration.match(/if not private\.is_admin_authorized\(\) then/g)?.length).toBeGreaterThanOrEqual(5);
    expect(migration).not.toMatch(/security definer/i);
  });

  it('isolates each record of a batch and re-raises authorization failures', () => {
    const bulk = migration.slice(migration.indexOf('create or replace function public.admin_bulk_recycle'));
    expect(bulk.match(/exception when others then/g)).toHaveLength(3);
    expect(bulk.match(/if v_state = '42501' then raise; end if;/g)).toHaveLength(3);
    expect(bulk.match(/order by pg_catalog\.array_position\(array\['excerpt','edition','topic','book','author'\], i\.type\), i\.id loop/g)).toHaveLength(3);
    expect(bulk).toContain("raise exception 'operation identifier reused' using errcode='22023'");
    expect(bulk).toContain("'repeated',true");
  });

  it('remembers released links for restoration and relinks only what is still valid', () => {
    expect(migration).toContain('create table public.recycled_links');
    expect(migration).not.toMatch(/recycled_links[^;]*references public\./);
    expect(migration).toContain('where e.author_id is null');
    expect(migration).toContain('where e.book_id is null');
    expect(migration).toContain('exists(select 1 from public.books k where k.id = l.related_id and k.deleted_at is null)');
    expect(migration).toContain('exists(select 1 from public.excerpts e where e.id = l.related_id)');
    // Nothing here sets a publication state.
    expect(migration.slice(migration.indexOf('create or replace function private.reattach_recycled'), migration.indexOf('create trigger excerpts_recycled'))).not.toMatch(/status|publish/);
  });

  it('releases a recycled book\'s author links, remembering their positions, and restores only eligible authors', () => {
    expect(migration).toContain("select 'book',new.id,'book_author',author_id,position from public.book_authors where book_id = new.id;");
    expect(migration).toContain('delete from public.book_authors where book_id = new.id;');
    expect(migration).toContain('a.id = l.related_id and a.deleted_at is null');
    expect(migration).toContain('not exists(select 1 from public.book_authors b where b.book_id = new.id and b.author_id = l.related_id)');
  });

  it('restores author positions from the saved value with a deterministic, non-overwriting fallback', () => {
    expect(migration).toContain('create or replace function private.free_author_position(p_book uuid, p_preferred integer)');
    expect(migration).toContain('order by l.position, l.related_id loop');
    expect(migration.match(/private\.free_author_position\(/g)?.length).toBe(3);
    expect(migration).not.toContain('max(b.position) + 1 from public.book_authors b where b.book_id = l.related_id');
    expect(migration).toContain('k.id = l.related_id and k.deleted_at is null');
    expect(migration).toContain('k.id = l.related_id and k.deleted_at is not null');
    expect(migration.match(/on conflict do nothing;\n {4}end loop;/g)).toHaveLength(2);
  });

  it('scopes permanent-deletion cleanup by entity type and link kind', () => {
    expect(migration).not.toContain('owner_id=p_id or related_id=p_id or extra_id=p_id');
    const purge = migration.slice(migration.indexOf('delete from public.recycled_links where\n'), migration.indexOf('if p_entity_type = \'excerpt\' then delete from public.excerpts'));
    expect(purge).toContain('(owner_type = p_entity_type and owner_id = p_id)');
    for (const clause of ["p_entity_type = 'excerpt' and link_kind in", "p_entity_type = 'book' and owner_type = 'author' and link_kind = 'book_author'", "p_entity_type = 'author' and owner_type = 'book' and link_kind = 'book_author'", "p_entity_type = 'edition' and owner_type = 'book' and link_kind = 'edition_book'", "p_entity_type = 'edition' and owner_type = 'book' and link_kind = 'excerpt_edition' and extra_id = p_id"]) expect(purge).toContain(clause);
    expect(purge).not.toMatch(/\bor related_id = p_id\b|\bor extra_id = p_id\b/);
  });

  it('records its tracking row', () => {
    expect(migration).toContain("values('20261207100110','independent deletion and recycle bin')");
  });
});

describe('database tests and interface', () => {
  const script = read('supabase/tests/independent_deletion.sql');

  it('the database test script covers every required scenario and ends in a rollback', () => {
    for (const phrase of [
      'book survives its author', 'excerpt survives, author emptied', 'edition survives its book without one', 'excerpt keeps its book when its edition is recycled',
      'excerpts survive', 'a restored excerpt stays unpublished', 'a formerly published excerpt is not republished', 'author purged', 'book survives a purged author',
      'edition survives a purged book', 'excerpts survive a purged edition', 'excerpts survive a purged topic', 'late reference emptied', 'surviving excerpt relinked',
      'three processed, two skipped', 'a repeated submission returns the stored result', 'two restored, two skipped', 'two deleted, two skipped', 'ten of ten recycled',
      'ten of ten deleted', 'recycled book released its author links', 'original positions remembered', 'restored author gets its original position when it is free', 'the author who took the position is not overwritten', 'fallback is the first position after the last', 'purging the topic kept the author', 'bc: fallback is the first position after the last, once', 'pu1: the topic with the same identifier keeps its remembered link', 'pu2: nothing remembered points at the deleted book', ': exactly one link, not lost and not duplicated', ': no stale remembered link', ': the restored author is not reconnected to the recycled book', ': exactly one link restored at its saved position', ': original position preserved', 'purging an excerpt kept the book', 'no stale reference remains', 'unauthorized bulk recycling unexpectedly succeeded', 'unauthorized bulk deletion unexpectedly succeeded',
      'anonymous deletion unexpectedly succeeded',
    ]) expect(script).toContain(phrase);
    expect(script).toContain("'aal', 'aal1'");
    expect(script.trimEnd().split('\n').filter((line) => /^rollback;$/.test(line))).toHaveLength(1);
    expect(script).toContain('select count(*) as leftover_zzid_rows');
    // The hosted SQL Editor appends a statement for every new table after the final rollback, so the script creates none.
    expect(script).not.toMatch(/create\s+(?:temp\s+|temporary\s+|unlogged\s+)?table\s/i);
  });

  it('the recycle bin and record pages no longer treat a reference as a block', () => {
    const bin = read('src/pages/admin/recycle.astro');
    expect(bin).not.toContain('cannot be deleted yet');
    expect(bin).not.toContain('blockers');
    const record = read('src/pages/admin/[collection]/[id].astro');
    expect(record).not.toContain('blocksRecycle');
    expect(read('src/server/source-records.ts')).not.toContain('blocksRecycle');
  });

  it('reversible bulk actions run at once; only permanent deletion asks once, with the typed word', () => {
    const selection = read('src/components/admin/BulkSelection.astro');
    expect(selection.match(/confirmDialog\(/g)).toHaveLength(1);
    expect(selection).toContain("typed: 'DELETE'");
    expect(selection).toContain('if (deleting) {');
    expect(selection).toContain('data-primary-label');
    for (const page of ['src/pages/admin/recycle.astro', 'src/pages/admin/[collection]/index.astro', 'src/pages/admin/excerpts/index.astro']) {
      const source = read(page);
      expect(source).toContain('describeBulk(');
      expect(source).toContain('refusedIds=[]');
      expect(source).not.toContain("Astro.redirect(`${back.pathname}${back.search}`");
    }
    expect(read('src/pages/admin/[collection]/index.astro')).not.toContain("collection!=='editions'&&");
  });
});
