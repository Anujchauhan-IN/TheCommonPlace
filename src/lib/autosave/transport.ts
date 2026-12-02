import type { SaveResponse, Transport } from './engine';

export interface DraftTransport extends Transport {
  /** Discards working changes, or recycles a never-saved (`delete`) or saved (`recycle`) draft. */
  remove(excerptId: string, adminId: string, action: 'discard' | 'delete' | 'recycle', draft: number | null, base: number | null): Promise<SaveResponse>;
  readonly csrf: string;
}

export function createDraftTransport(initialCsrf: string, request: typeof fetch = (...input) => fetch(...input)): DraftTransport {
  let csrf = initialCsrf;
  async function post(excerptId: string, body: Record<string, unknown>): Promise<SaveResponse> {
    let response: Response;
    try {
      response = await request(`/api/admin/excerpts/${excerptId}/draft`, { method: 'POST', credentials: 'same-origin', redirect: 'manual', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    } catch { return { ok: false, reason: 'offline', message: 'No connection. Saving will resume automatically.' }; }
    const data = await response.json().catch(() => null) as { base?: unknown; draft?: unknown; error?: unknown; message?: unknown } | null;
    const message = typeof data?.message === 'string' ? data.message : '';
    if (response.ok) return typeof data?.base === 'number' && typeof data.draft === 'number' ? { ok: true, base: data.base, draft: data.draft } : { ok: false, reason: 'offline' };
    if (data?.error === 'different-admin') return { ok: false, reason: 'wrong-admin' };
    if (response.status === 401 || response.status === 403) return { ok: false, reason: 'auth' };
    if (response.status === 409 || response.status === 404) return { ok: false, reason: 'conflict', message };
    if (response.status === 400 || response.status === 413) return { ok: false, reason: 'invalid', message };
    return { ok: false, reason: 'offline', message };
  }
  return {
    get csrf() { return csrf; },
    save: (excerptId, adminId, pending) => post(excerptId, { action: 'save', admin_id: adminId, mutation_id: pending.mutationId, base: pending.base, draft: pending.draft, snapshot: pending.snapshot }),
    remove: (excerptId, adminId, action, draft, base) => post(excerptId, { action, admin_id: adminId, draft, ...(action === 'recycle' ? { base } : {}) }),
    async session() {
      try {
        const response = await request('/api/admin/session', { credentials: 'same-origin', redirect: 'manual', cache: 'no-store' });
        if (!response.ok) return null;
        const body: unknown = await response.json();
        const data = body as { admin_id?: unknown; csrf?: unknown };
        if (typeof data.admin_id !== 'string' || typeof data.csrf !== 'string') return null;
        csrf = data.csrf;
        return { adminId: data.admin_id };
      } catch { return null; }
    },
  };
}
