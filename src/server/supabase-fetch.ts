export type SupabaseFetchTarget =
  | 'auth-token'
  | 'auth-recovery'
  | 'auth-verify'
  | 'auth-user'
  | 'supabase-api';

export interface SupabaseFetchEvent {
  target: SupabaseFetchTarget;
  method: string;
  phase: 'response' | 'transport' | 'response-body';
  status: number | null;
  durationMs: number;
  errorName: string | null;
  errorCode: string | null;
}

export interface SupabaseFetchTrace {
  last?: SupabaseFetchEvent;
}

function classifyTarget(input: RequestInfo | URL): SupabaseFetchTarget {
  try {
    const value = input instanceof Request ? input.url : String(input);
    const path = new URL(value).pathname;
    if (path === '/auth/v1/token') return 'auth-token';
    if (path === '/auth/v1/recover') return 'auth-recovery';
    if (path === '/auth/v1/verify') return 'auth-verify';
    if (path === '/auth/v1/user' || path === '/auth/v1/logout') return 'auth-user';
  } catch {
    // Keep diagnostics generic when a nonstandard RequestInfo is supplied.
  }
  return 'supabase-api';
}

function unknownProperty(value: object, key: string): unknown {
  return Reflect.get(value, key) as unknown;
}

function safeError(error: unknown): { name: string | null; code: string | null } {
  if (typeof error !== 'object' || error === null) return { name: null, code: null };
  const name = unknownProperty(error, 'name');
  const code = unknownProperty(error, 'code');
  const cause = unknownProperty(error, 'cause');
  const causeCode = typeof cause === 'object' && cause !== null ? unknownProperty(cause, 'code') : null;
  return {
    name: typeof name === 'string' ? name : null,
    code: typeof code === 'string' ? code : typeof causeCode === 'string' ? causeCode : null,
  };
}

function record(trace: SupabaseFetchTrace | undefined, event: SupabaseFetchEvent): void {
  if (trace) trace.last = event;
  if (import.meta.env.DEV && (event.phase !== 'response' || (event.status ?? 500) >= 500)) {
    console.error('[supabase fetch diagnostic]', event);
  }
}

export function developmentSupabaseFetchMessage(trace: SupabaseFetchTrace): string {
  const event = trace.last;
  if (!event) return 'Fetch diagnostic: no Supabase request was recorded.';
  const details = [
    event.phase,
    event.status === null ? null : `HTTP ${event.status}`,
    event.errorCode,
    event.errorName,
  ].filter((value): value is string => Boolean(value));
  return `Fetch diagnostic: ${event.target} (${details.join(', ')}).`;
}

// Failures that happen before anything is sent, so that sending again repeats nothing.
const NOT_SENT = new Set(['EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

/**
 * For public reads only, in place of the library's retries: as many attempts, but with short pauses instead of 1, 2
 * and 4 seconds, no new attempt once a page has waited long, and a limit on any one attempt. The limit is well above
 * a slow lookup (5s) followed by a slow connection, so that a slow answer is not turned into a failure.
 */
export function createPublicReadFetch(base: typeof fetch = createSupabaseFetch(), { timeoutMs = 15_000, pausesMs = [250, 500, 1000], retryWithinMs = 12_000 } = {}): typeof fetch {
  return async (input, init) => {
    const reading = (init?.method ?? 'GET') === 'GET';
    const started = performance.now();
    for (let tried = 0; ; tried += 1) {
      const pause = pausesMs[tried];
      const mayRepeat = () => pause !== undefined && performance.now() - started < retryWithinMs;
      const limit = AbortSignal.timeout(timeoutMs);
      try {
        const response = await base(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
        if (!reading || (response.status !== 503 && response.status !== 520) || !mayRepeat()) return response;
        await response.body?.cancel();
      } catch (error) {
        const { name, code } = safeError(error);
        // An attempt that ran out of time is not repeated: that would only double the wait.
        if (name === 'TimeoutError' || name === 'AbortError' || !(reading || NOT_SENT.has(code ?? '')) || !mayRepeat()) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  };
}

export function createSupabaseFetch(trace?: SupabaseFetchTrace): typeof fetch {
  const platformFetch = globalThis.fetch.bind(globalThis);
  return async (input, init) => {
    const started = performance.now();
    const target = classifyTarget(input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    let response: Response;
    try {
      response = await platformFetch(input, init);
    } catch (error) {
      const safe = safeError(error);
      record(trace, {
        target,
        method,
        phase: 'transport',
        status: null,
        durationMs: Math.round(performance.now() - started),
        errorName: safe.name,
        errorCode: safe.code,
      });
      throw error;
    }

    if (!target.startsWith('auth-')) {
      record(trace, {
        target,
        method,
        phase: 'response',
        status: response.status,
        durationMs: Math.round(performance.now() - started),
        errorName: null,
        errorCode: null,
      });
      return response;
    }

    try {
      const body = await response.arrayBuffer();
      record(trace, {
        target,
        method,
        phase: 'response',
        status: response.status,
        durationMs: Math.round(performance.now() - started),
        errorName: null,
        errorCode: null,
      });
      // These statuses may not carry a body at all; sign-out answers 204. Passing even an empty one throws, which would stop
      // the library from clearing the sign-in cookies.
      return new Response([204, 205, 304].includes(response.status) ? null : body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    } catch (error) {
      const safe = safeError(error);
      record(trace, {
        target,
        method,
        phase: 'response-body',
        status: response.status,
        durationMs: Math.round(performance.now() - started),
        errorName: safe.name,
        errorCode: safe.code,
      });
      throw error;
    }
  };
}
