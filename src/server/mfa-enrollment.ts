import type { Factor } from '@supabase/supabase-js';

export const ADMIN_TOTP_FRIENDLY_NAME = 'The Commonplace administrator';

type TotpFactor = Factor<'totp'>;

type ListFactorsResult = Promise<{
  data: { all: Factor[] } | null;
  error: unknown;
}>;

type EnrollResult = Promise<{
  data: { id: string; totp: { qr_code: string; secret: string } } | null;
  error: unknown;
}>;

type UnenrollResult = Promise<{
  data: unknown;
  error: unknown;
}>;

type AssuranceResult = Promise<{
  data: { currentLevel: string | null } | null;
  error: unknown;
}>;

export interface TotpMfaApi {
  listFactors(): ListFactorsResult;
  getAuthenticatorAssuranceLevel(): AssuranceResult;
  enroll(params: { factorType: 'totp'; friendlyName: string }): EnrollResult;
  unenroll(params: { factorId: string }): UnenrollResult;
}

export interface TotpFactorSnapshot {
  verified: TotpFactor[];
  unverified: TotpFactor[];
}

export type TotpInspection =
  | { status: 'ready'; snapshot: TotpFactorSnapshot }
  | { status: 'error'; error: unknown };

export type TotpEnrollmentResult =
  | { status: 'enrolled'; enrollment: { id: string; qrCode: string; secret: string } }
  | { status: 'verified-factor-exists'; snapshot: TotpFactorSnapshot }
  | { status: 'enrollment-in-progress'; snapshot: TotpFactorSnapshot }
  | { status: 'restart-requires-aal1'; snapshot: TotpFactorSnapshot }
  | { status: 'error'; stage: 'list' | 'enroll' | 'unenroll'; error: unknown };

function authErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as Record<string, unknown>).code;
  return typeof code === 'string' ? code : null;
}

export async function inspectTotpFactors(api: TotpMfaApi): Promise<TotpInspection> {
  try {
    const factors = await api.listFactors();
    if (factors.error || !factors.data) return { status: 'error', error: factors.error };

    const totp = factors.data.all.filter((factor): factor is TotpFactor => factor.factor_type === 'totp');
    return {
      status: 'ready',
      snapshot: {
        verified: totp.filter((factor) => factor.status === 'verified'),
        unverified: totp.filter((factor) => factor.status === 'unverified'),
      },
    };
  } catch (error) {
    return { status: 'error', error };
  }
}

function blockedBy(snapshot: TotpFactorSnapshot): TotpEnrollmentResult | null {
  if (snapshot.verified.length > 0) return { status: 'verified-factor-exists', snapshot };
  if (snapshot.unverified.length > 0) return { status: 'enrollment-in-progress', snapshot };
  return null;
}

async function enrollFreshFactor(api: TotpMfaApi): Promise<TotpEnrollmentResult> {
  let enrolled: Awaited<EnrollResult>;
  try {
    enrolled = await api.enroll({ factorType: 'totp', friendlyName: ADMIN_TOTP_FRIENDLY_NAME });
  } catch (error) {
    return { status: 'error', stage: 'enroll', error };
  }
  if (!enrolled.error && enrolled.data) {
    return {
      status: 'enrolled',
      enrollment: {
        id: enrolled.data.id,
        qrCode: enrolled.data.totp.qr_code,
        secret: enrolled.data.totp.secret,
      },
    };
  }

  if (authErrorCode(enrolled.error) === 'mfa_factor_name_conflict') {
    const inspection = await inspectTotpFactors(api);
    if (inspection.status === 'error') return { status: 'error', stage: 'list', error: inspection.error };
    const blocked = blockedBy(inspection.snapshot);
    if (blocked) return blocked;
  }

  return { status: 'error', stage: 'enroll', error: enrolled.error };
}

export async function startTotpEnrollment(api: TotpMfaApi): Promise<TotpEnrollmentResult> {
  const inspection = await inspectTotpFactors(api);
  if (inspection.status === 'error') return { status: 'error', stage: 'list', error: inspection.error };
  return blockedBy(inspection.snapshot) ?? enrollFreshFactor(api);
}

export async function restartTotpEnrollment(api: TotpMfaApi): Promise<TotpEnrollmentResult> {
  const inspection = await inspectTotpFactors(api);
  if (inspection.status === 'error') return { status: 'error', stage: 'list', error: inspection.error };
  if (inspection.snapshot.verified.length > 0) {
    return { status: 'verified-factor-exists', snapshot: inspection.snapshot };
  }

  try {
    const assurance = await api.getAuthenticatorAssuranceLevel();
    if (assurance.error || !assurance.data) {
      return { status: 'error', stage: 'list', error: assurance.error };
    }
    // Supabase requires AAL2 to remove a verified factor. Restrict restart to an
    // AAL1 request so a factor verified concurrently cannot be deleted by this request.
    if (assurance.data.currentLevel !== 'aal1') {
      return { status: 'restart-requires-aal1', snapshot: inspection.snapshot };
    }
  } catch (error) {
    return { status: 'error', stage: 'list', error };
  }

  for (const factor of inspection.snapshot.unverified) {
    try {
      const removed = await api.unenroll({ factorId: factor.id });
      if (removed.error && authErrorCode(removed.error) !== 'mfa_factor_not_found') {
        return { status: 'error', stage: 'unenroll', error: removed.error };
      }
    } catch (error) {
      return { status: 'error', stage: 'unenroll', error };
    }
  }

  const current = await inspectTotpFactors(api);
  if (current.status === 'error') return { status: 'error', stage: 'list', error: current.error };
  const blocked = blockedBy(current.snapshot);
  if (blocked) return blocked;
  return enrollFreshFactor(api);
}
