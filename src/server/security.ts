import type { APIContext } from 'astro';

const CSRF_COOKIE = 'commonplace_csrf';

export function issueCsrfToken(context: APIContext): string {
  const existing = context.cookies.get(CSRF_COOKIE)?.value;
  if (existing) return existing;
  const token = crypto.randomUUID();
  context.cookies.set(CSRF_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: context.url.protocol === 'https:',
    path: '/',
    maxAge: 60 * 60 * 12,
  });
  return token;
}

export function verifySameOrigin(context: APIContext): boolean {
  const origin = context.request.headers.get('origin');
  return origin !== null && origin === context.url.origin;
}

export function verifyCsrfToken(context: APIContext, submitted: FormDataEntryValue | null): boolean {
  const cookie = context.cookies.get(CSRF_COOKIE)?.value;
  return typeof submitted === 'string' && Boolean(cookie) && submitted === cookie;
}

export async function readFormDataWithinLimit(context: APIContext, maximumBytes = 1024 * 1024): Promise<FormData | null> {
  const declaredLength = Number(context.request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) return null;
  try {
    const copy = context.request.clone();
    if ((await copy.arrayBuffer()).byteLength > maximumBytes) return null;
    return await context.request.formData();
  } catch {
    return null;
  }
}
