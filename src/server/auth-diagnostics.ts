export type AuthFailureStage =
  | 'configuration'
  | 'form-validation'
  | 'password-sign-in'
  | 'password-recovery-request'
  | 'password-recovery-token'
  | 'password-recovery-mfa'
  | 'password-update'
  | 'mfa-factor-list'
  | 'mfa-enrollment'
  | 'mfa-restart'
  | 'mfa-verification'
  | 'admin-session';

export interface AuthFailureDiagnostic {
  stage: AuthFailureStage;
  name: string;
  code: string | null;
  status: number | null;
  networkCode: string | null;
}

function property(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

function stringProperty(value: unknown, key: string): string | null {
  const candidate = property(value, key);
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : null;
}

function numberProperty(value: unknown, key: string): number | null {
  const candidate = property(value, key);
  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null;
}

export function describeAuthFailure(stage: AuthFailureStage, error: unknown): AuthFailureDiagnostic {
  const cause = property(error, 'cause');
  return {
    stage,
    name: stringProperty(error, 'name') ?? 'UnknownAuthError',
    code: stringProperty(error, 'code'),
    status: numberProperty(error, 'status'),
    networkCode: stringProperty(cause, 'code'),
  };
}

export function isRetryableAuthFailure(diagnostic: AuthFailureDiagnostic): boolean {
  return diagnostic.name === 'AuthRetryableFetchError' || diagnostic.status === 0 || (diagnostic.status ?? 0) >= 500;
}

export function developmentAuthMessage(diagnostic: AuthFailureDiagnostic): string {
  const details = [
    diagnostic.code,
    diagnostic.status === null ? null : `HTTP ${diagnostic.status}`,
    diagnostic.networkCode,
    diagnostic.name,
  ].filter((value, index, values): value is string => Boolean(value) && values.indexOf(value) === index);
  return `Development diagnostic: ${diagnostic.stage}${details.length > 0 ? ` (${details.join(', ')})` : ''}.`;
}

export function logDevelopmentAuthFailure(diagnostic: AuthFailureDiagnostic): void {
  if (!import.meta.env.DEV) return;
  console.error('[admin-auth diagnostic]', diagnostic);
}
