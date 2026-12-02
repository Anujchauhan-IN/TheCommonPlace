import { readFile } from 'node:fs/promises';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import type { Database } from '../database.types';
import { getEditorialCounts, getRecentDrafts } from '../src/server/admin-dashboard';

type QueryTrace = { operation: string; arguments: unknown[] }[];

function createCountClient(counts: number[], failAt = -1) {
  const traces: QueryTrace[] = [];
  let queryIndex = 0;

  const client = {
    from(table: string) {
      expect(table).toBe('excerpts');
      const index = queryIndex++;
      const trace: QueryTrace = [];
      traces.push(trace);
      const builder = {
        select(...arguments_: unknown[]) {
          trace.push({ operation: 'select', arguments: arguments_ });
          return builder;
        },
        is(...arguments_: unknown[]) {
          trace.push({ operation: 'is', arguments: arguments_ });
          return builder;
        },
        not(...arguments_: unknown[]) {
          trace.push({ operation: 'not', arguments: arguments_ });
          return builder;
        },
        eq(...arguments_: unknown[]) {
          trace.push({ operation: 'eq', arguments: arguments_ });
          return builder;
        },
        in(...arguments_: unknown[]) {
          trace.push({ operation: 'in', arguments: arguments_ });
          return builder;
        },
        gt(...arguments_: unknown[]) {
          trace.push({ operation: 'gt', arguments: arguments_ });
          return builder;
        },
        lte(...arguments_: unknown[]) {
          trace.push({ operation: 'lte', arguments: arguments_ });
          return builder;
        },
        then(resolve: (value: { count: number; error: Error | null }) => unknown) {
          return Promise.resolve(resolve({
            count: counts[index] ?? 0,
            error: index === failAt ? new Error('count unavailable') : null,
          }));
        },
      };
      return builder;
    },
  };

  return { client: client as unknown as SupabaseClient<Database>, traces };
}

describe('Phase 04.1 administration shell', () => {
  it('counts due scheduled excerpts as live and future publication as scheduled', async () => {
    const now = new Date('2026-11-29T12:00:00.000Z');
    const { client, traces } = createCountClient([3, 4, 5, 6, 7]);

    await expect(getEditorialCounts(client, now)).resolves.toEqual({
      available: true,
      counts: { drafts: 3, scheduled: 4, live: 5, unpublished: 6, recycled: 7 },
    });

    expect(traces[1]).toContainEqual({ operation: 'gt', arguments: ['publish_at', now.toISOString()] });
    expect(traces[2]).toContainEqual({ operation: 'lte', arguments: ['publish_at', now.toISOString()] });
    expect(traces[1]).toContainEqual({ operation: 'in', arguments: ['status', ['published', 'scheduled']] });
    expect(traces[2]).toContainEqual({ operation: 'in', arguments: ['status', ['published', 'scheduled']] });
  });

  it('loads no more than five recently edited active drafts', async () => {
    const trace: QueryTrace = [];
    const row={id:'10000000-0000-4000-8000-000000000001',title:'Draft',body:'Body',updated_at:'2026-11-30T00:00:00.000Z'};
    const rows=[row];
    const builder={
      select(...arguments_:unknown[]){trace.push({operation:'select',arguments:arguments_});return builder;},
      is(...arguments_:unknown[]){trace.push({operation:'is',arguments:arguments_});return builder;},
      eq(...arguments_:unknown[]){trace.push({operation:'eq',arguments:arguments_});return builder;},
      order(...arguments_:unknown[]){trace.push({operation:'order',arguments:arguments_});return builder;},
      limit(...arguments_:unknown[]){trace.push({operation:'limit',arguments:arguments_});return Promise.resolve({data:rows,error:null});},
    };
    const client={from:()=>builder} as unknown as SupabaseClient<Database>;
    await expect(getRecentDrafts(client)).resolves.toEqual([{id:row.id,title:'Draft',body:'Body',updatedAt:row.updated_at}]);
    expect(trace).toContainEqual({operation:'is',arguments:['deleted_at',null]});
    expect(trace).toContainEqual({operation:'eq',arguments:['status','draft']});
    expect(trace).toContainEqual({operation:'limit',arguments:[5]});
  });

  it('shows an unavailable state instead of false zero counts when a query fails', async () => {
    const { client } = createCountClient([0, 0, 0, 0, 0], 2);
    await expect(getEditorialCounts(client)).resolves.toEqual({ available: false });
  });

  it('exposes only available administration navigation', async () => {
    const layout = await readFile('src/layouts/AdminLayout.astro', 'utf8');
    expect(layout).toContain("{ label: 'Dashboard', href: '/admin'");
    expect(layout).toContain("{ label: 'Drafts', href: '/admin/excerpts?status=draft'");
    for (const route of ['excerpts', 'authors', 'books', 'editions', 'topics']) expect(layout).toContain(`href: '/admin/${route}'`);
    expect(layout).toContain("href: '/admin/export'");
    expect(layout).not.toMatch(/href:\s*'\/admin\/(revisions|trash)'/);
    expect(layout).toContain('method="post" action="/admin/logout"');
    expect(layout).toContain('name="csrf"');
    expect(layout).toContain('noindex, nofollow');
  });

  it('keeps the shell mobile-first and uses compact accessible controls', async () => {
    const styles = await readFile('src/styles/global.css', 'utf8');
    expect(styles).toContain('.admin-mobile-menu');
    expect(styles).toContain('@media (min-width: 800px)');
    expect(styles).toMatch(/\.admin-icon-action\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/s);
    expect(styles).toMatch(/\.admin-mobile-menu a,[\s\S]*?min-height:\s*48px;/);
    expect(styles).not.toMatch(/\.admin-(?:frame|topbar|sidebar|main|overview|counts|workspace-note)[^{]*\{[^}]*box-shadow:/s);
  });
});
