/**
 * Phase 09: simultaneous permanent deletion, restoration, retries and publication on the same records.
 * Calls the database functions directly and in parallel (approved for temporary records only), with the signed-in
 * administrator's own token. A second saved session is used for one side when E2E_SECOND_SESSION names it.
 */
import { randomUUID } from 'node:crypto';
import type { Browser } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { accessTokenFrom } from './access.ts';
import { bulk, compose, createSource, recycleExcerpt, saveDraft, visit } from './app.ts';
import { cleanup } from './cleanup.ts';
import { mutationOptIn, projectRef } from './config.ts';
import { Ledger } from './ledger.ts';
import { loadSession, openAuthenticated, requireServer, type Authenticated } from './session.ts';

const mutation = mutationOptIn();
const SLOW = 1_800_000;
interface Reply { ok: boolean; code: string; data: unknown }
interface Row { id: string; revision: number; deleted_at: string | null; status?: string; slug?: string }

describe.skipIf(!mutation)('phase 09 concurrent database operations', { timeout: SLOW }, () => {
  const ledger = new Ledger(mutation ?? { runId: 'unused', marker: 'unused' });
  const { marker } = ledger;
  let browser: Browser;
  let session: Authenticated;
  let base = '';
  let key = '';
  const tokens: string[] = [];
  const topics: string[] = [];
  const excerpts = { purge: '', publish: '' };

  const env = (name: string) => {
    const line = readFileSync('.env', 'utf8').split('\n').find((item) => item.startsWith(`${name}=`)) ?? '';
    return line.slice(name.length + 1).trim().replace(/^["']|["']$/g, '').replace(/\/$/, '');
  };
  const rest = async (path: string, side: number, body?: unknown): Promise<Reply> => {
    const reply = await fetch(`${base}/rest/v1/${path}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(120_000),
      headers: { apikey: key, Authorization: `Bearer ${tokens[side % tokens.length]}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await reply.json().catch(() => null) as { code?: string } | null;
    return { ok: reply.ok, code: reply.ok ? '' : data?.code ?? String(reply.status), data };
  };
  const rows = async (table: string, ids: string[], columns = 'id,revision,deleted_at') => {
    const reply = await rest(`${table}?id=in.(${ids.join(',')})&select=${columns}`, 0);
    expect(reply.ok, `read ${table}: ${reply.code}`).toBe(true);
    return new Map((reply.data as Row[]).map((row) => [row.id, row]));
  };
  const items = async (ids: string[]) => { const found = await rows('topics', ids); return ids.map((id) => ({ type: 'topic', id, revision: found.get(id)!.revision })); };
  const bulkPurge = (selection: unknown[], operation: string, side: number) => rest('rpc/admin_bulk_purge', side, { p_items: selection, p_confirmation: 'DELETE', p_operation_id: operation });
  const bulkRestore = (selection: unknown[], operation: string, side: number) => rest('rpc/admin_bulk_restore', side, { p_items: selection, p_operation_id: operation });
  const noDeadlock = (...replies: Reply[]) => expect(replies.map((reply) => reply.code).filter((code) => ['40P01', '55P03', '57014'].includes(code))).toEqual([]);
  const present = async (ids: string[]) => { const found = await rows('topics', ids); return ids.map((id) => found.has(id) ? (found.get(id)!.deleted_at ? 'bin' : 'active') : 'gone'); };

  beforeAll(async () => {
    await requireServer();
    browser = await launchChromium();
    session = await openAuthenticated(browser);
    base = env('PUBLIC_SUPABASE_URL');
    key = env('PUBLIC_SUPABASE_PUBLISHABLE_KEY');
    for (let index = 0; index < 11; index++) topics.push(await createSource(session.page, ledger, 'topic', `race-${String(index).padStart(2, '0')}`));
    await bulk(session.page, ledger, `/admin/topics?${new URLSearchParams({ q: `${marker} race`, select: 'all' })}`, topics);
    for (const name of ['purge', 'publish'] as const) {
      excerpts[name] = await compose(session.page, ledger, `${name}-race`, `${name} race passage`);
      await saveDraft(session.page);
    }
    await recycleExcerpt(session.page, ledger, excerpts.purge);
    await visit(session.page, '/admin');
    tokens.push(accessTokenFrom(await session.context.cookies(), projectRef()));
    const second = process.env.E2E_SECOND_SESSION;
    if (second) tokens.push(accessTokenFrom(loadSession(second).cookies, projectRef()));
    console.log(`sides: ${tokens.length === 2 ? 'two separate administrator sessions' : 'ONE administrator session, two parallel connections'}`);
  }, SLOW);

  afterAll(async () => {
    try {
      if (!session) return;
      const left = await cleanup(session.page, ledger);
      if (left.length) throw new Error(`Cleanup incomplete: ${left.join(', ')}. Run \`npm run e2e:cleanup\` with the same E2E_RUN_ID.`);
    } finally { await session?.close(); await browser?.close(); }
  }, SLOW);

  it('lets exactly one of two overlapping bulk deletions succeed, in opposite order, without deadlock', async () => {
    const ids = [topics[0]!, topics[1]!];
    const selection = await items(ids);
    const [a, b] = await Promise.all([bulkPurge(selection, randomUUID(), 0), bulkPurge([...selection].reverse(), randomUUID(), 1)]);
    noDeadlock(a, b);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(await present(ids)).toEqual(['gone', 'gone']);
  });

  it('never deletes a record restored meanwhile: the deletion or the restoration wins whole', async () => {
    const ids = [topics[2]!, topics[3]!, topics[4]!];
    const selection = await items(ids);
    const [purge, restore] = await Promise.all([bulkPurge(selection, randomUUID(), 0), rest('rpc/admin_set_source_recycled', 1, { p_entity_type: 'topic', p_id: ids[1], p_expected_revision: selection[1]!.revision, p_recycled: false })]);
    noDeadlock(purge, restore);
    expect([purge.ok, restore.ok].filter(Boolean)).toHaveLength(1);
    expect(await present(ids)).toEqual(purge.ok ? ['gone', 'gone', 'gone'] : ['bin', 'active', 'bin']);
    console.log(`bulk delete against single restore: ${purge.ok ? 'deletion' : 'restoration'} won`);
  });

  it('keeps a bulk restoration and a bulk deletion of the same records all-or-nothing', async () => {
    const ids = [topics[5]!, topics[6]!];
    const selection = await items(ids);
    const [restore, purge] = await Promise.all([bulkRestore(selection, randomUUID(), 0), bulkPurge([...selection].reverse(), randomUUID(), 1)]);
    noDeadlock(restore, purge);
    expect([restore.ok, purge.ok].filter(Boolean)).toHaveLength(1);
    expect(await present(ids)).toEqual(restore.ok ? ['active', 'active'] : ['gone', 'gone']);
    console.log(`bulk restore against bulk delete: ${restore.ok ? 'restoration' : 'deletion'} won`);
  });

  it('lets each administrator retry only their own bulk request, and refuses the other one\'s identifier without deleting more', async () => {
    const ids = [topics[7]!, topics[8]!];
    const selection = await items(ids);
    const operations = [randomUUID(), randomUUID()];
    // Two administrators send the same selection together, each under an identifier of their own.
    const first = await Promise.all([bulkPurge(selection, operations[0]!, 0), bulkPurge(selection, operations[1]!, 1)]);
    noDeadlock(...first);
    const winner = first.findIndex((reply) => reply.ok);
    // Everything below is read and asserted whatever the replies were, so the state is always checked.
    const afterFirst = await present([...ids, topics[9]!]);
    const winners = first.filter((reply) => reply.ok).length;
    const own = winner < 0 ? null : await bulkPurge(selection, operations[winner]!, winner);
    const loser = winner < 0 ? 0 : 1 - winner;
    const foreign = winner < 0 ? null : await bulkPurge(selection, operations[winner]!, loser);
    const loserRetry = winner < 0 ? null : await bulkPurge(selection, operations[loser]!, loser);
    noDeadlock(...[own, foreign, loserRetry].filter((reply): reply is Reply => reply !== null));
    const afterAll = await present([...ids, topics[9]!]);
    console.log(`overlapping bulk deletion by two administrators: administrator ${winner + 1} won; loser answered ${first[loser]!.code || 'ok'}; own retry ${own?.ok}; other's identifier ${foreign?.code}; loser's own retry ${loserRetry?.code || 'ok'}`);
    expect(afterFirst, 'state after the overlapping requests').toEqual(['gone', 'gone', 'bin']);
    expect(afterAll, 'state after every retry').toEqual(['gone', 'gone', 'bin']);
    expect(winners, 'exactly one administrator deleted').toBe(1);
    expect([own?.ok, own?.data], 'the winner\'s own retry repeats the original result').toEqual([true, 2]);
    expect([foreign?.ok, foreign?.code], 'the other administrator cannot reuse that identifier').toEqual([false, '22023']);
    expect(loserRetry?.ok, 'the refused administrator\'s own retry is still refused').toBe(false);
  });

  it('keeps single deletion, restoration and retries consistent', async () => {
    const [retried, contested] = [topics[9]!, topics[10]!];
    const [first, second] = await items([retried, contested]);
    const operation = randomUUID();
    const purge = (item: typeof first, id: string, side: number) => rest('rpc/admin_purge_recycled', side, { p_entity_type: 'topic', p_id: item!.id, p_expected_revision: item!.revision, p_confirmation: 'DELETE', p_operation_id: id });
    const both = await Promise.all([purge(first, operation, 0), purge(first, operation, 1)]);
    const later = await purge(first, operation, 0);
    noDeadlock(...both);
    const succeeded = [...both, later].filter((reply) => reply.ok).map((reply) => (reply.data as { repeated: boolean }).repeated);
    expect(succeeded.filter((repeated) => !repeated), 'deleted exactly once').toHaveLength(1);
    expect((later.data as { repeated: boolean }).repeated).toBe(true);
    const [deleted, restored] = await Promise.all([purge(second, randomUUID(), 0), rest('rpc/admin_set_source_recycled', 1, { p_entity_type: 'topic', p_id: contested, p_expected_revision: second!.revision, p_recycled: false })]);
    noDeadlock(deleted, restored);
    expect([deleted.ok, restored.ok].filter(Boolean)).toHaveLength(1);
    expect(await present([retried, contested])).toEqual(['gone', deleted.ok ? 'gone' : 'active']);
  });

  it('keeps excerpt deletion and restoration exclusive', async () => {
    const id = excerpts.purge;
    const revision = (await rows('excerpts', [id])).get(id)!.revision;
    const [deleted, restored] = await Promise.all([
      rest('rpc/admin_purge_recycled', 0, { p_entity_type: 'excerpt', p_id: id, p_expected_revision: revision, p_confirmation: 'DELETE', p_operation_id: randomUUID() }),
      rest('rpc/admin_restore_excerpt', 1, { p_id: id, p_expected_revision: revision, p_operation_id: randomUUID() }),
    ]);
    noDeadlock(deleted, restored);
    expect([deleted.ok, restored.ok].filter(Boolean)).toHaveLength(1);
    const after = (await rows('excerpts', [id], 'id,revision,deleted_at,status')).get(id);
    if (deleted.ok) expect(after).toBeUndefined();
    else expect([after?.deleted_at, after?.status]).toEqual([null, 'draft']);
    console.log(`excerpt delete against restore: ${deleted.ok ? 'deletion' : 'restoration'} won`);
  });

  it('publishes once when two requests arrive together, and a retry changes nothing', async () => {
    const id = excerpts.publish;
    const revision = (await rows('excerpts', [id])).get(id)!.revision;
    const request = (operation: string, side: number) => rest('rpc/admin_publish_excerpt', side, { p_id: id, p_action: 'publish_now', p_operation_id: operation, p_expected_state: 'draft', p_base_revision: revision, p_draft_revision: null, p_publish_at: null, p_slug: `${marker.toLowerCase()}-publish-race` });
    const operations = [randomUUID(), randomUUID()];
    const replies = await Promise.all([request(operations[0]!, 0), request(operations[1]!, 1)]);
    noDeadlock(...replies);
    expect(replies.map((reply) => reply.ok).filter(Boolean), replies.map((reply) => reply.code).join(',')).toHaveLength(1);
    const once = (await rows('excerpts', [id], 'id,revision,deleted_at,status')).get(id)!;
    expect(once.status).toBe('published');
    const retry = await request(String(operations[replies[0].ok ? 0 : 1]), 0);
    expect(retry.ok, retry.code).toBe(true);
    expect((await rows('excerpts', [id])).get(id)!.revision).toBe(once.revision);
  });
});
