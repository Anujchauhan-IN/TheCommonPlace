/** Effective publication states and the actions each allows. Shared by the server, the pages and the browser. */
export type EffectiveState = 'draft' | 'scheduled' | 'published' | 'unpublished' | 'recycled';
export type LiveState = Exclude<EffectiveState, 'recycled'>;
export type PublicationAction = 'publish_now' | 'schedule' | 'update_scheduled' | 'publish_changes' | 'unpublish' | 'return_to_draft' | 'reschedule';

export const publicationActions = ['publish_now', 'schedule', 'update_scheduled', 'publish_changes', 'unpublish', 'return_to_draft', 'reschedule'] as const satisfies readonly PublicationAction[];
/** These actions apply the working draft; the others change state only and leave it untouched. */
export const contentActions: readonly PublicationAction[] = ['publish_now', 'schedule', 'update_scheduled', 'publish_changes'];
export const timedActions: readonly PublicationAction[] = ['schedule', 'reschedule'];

const CLOCK_TOLERANCE_MS = 5 * 60_000;

export interface PublicationRow { status: string; publish_at: string | null; deleted_at: string | null }

/** A due scheduled excerpt is published everywhere, including administration; no job moves it. Mirrors `private.excerpt_effective_state`. */
export function effectiveState(row: PublicationRow, now: number = Date.now()): EffectiveState {
  if (row.deleted_at) return 'recycled';
  if (row.status === 'published' || row.status === 'scheduled') {
    const time = row.publish_at ? Date.parse(row.publish_at) : Number.NaN;
    // 'published' is only ever stamped with the database's own current time, which can be slightly ahead of the
    // reading clock (the request was timed before the call, or clocks differ). A schedule gets no such tolerance.
    const horizon = row.status === 'published' ? now + CLOCK_TOLERANCE_MS : now;
    return Number.isFinite(time) && time <= horizon ? 'published' : 'scheduled';
  }
  return row.status === 'unpublished' ? 'unpublished' : 'draft';
}

export interface ActionSet { primary: PublicationAction; menu: PublicationAction[] }
const SETS: Record<LiveState, ActionSet> = {
  draft: { primary: 'publish_now', menu: ['schedule'] },
  scheduled: { primary: 'publish_now', menu: ['reschedule', 'update_scheduled', 'return_to_draft'] },
  published: { primary: 'publish_changes', menu: ['unpublish'] },
  unpublished: { primary: 'publish_now', menu: ['schedule', 'return_to_draft'] },
};
export function actionSet(state: EffectiveState): ActionSet | null { return state === 'recycled' ? null : SETS[state]; }
export function actionAllowed(state: EffectiveState, action: PublicationAction): boolean {
  const set = actionSet(state);
  return Boolean(set && (set.primary === action || set.menu.includes(action)));
}

export const ACTION_LABELS: Record<PublicationAction, string> = {
  publish_now: 'Publish now', schedule: 'Schedule…', update_scheduled: 'Update scheduled content', publish_changes: 'Publish changes',
  unpublish: 'Unpublish', return_to_draft: 'Return to draft', reschedule: 'Reschedule…',
};
export const STATE_LABELS: Record<EffectiveState, string> = { draft: 'Draft', scheduled: 'Scheduled', published: 'Live now', unpublished: 'Unpublished', recycled: 'Recycled' };

/** Times are stored in UTC and shown in India Standard Time (UTC+05:30, no daylight saving). */
export const ADMIN_TIME_ZONE = 'Asia/Kolkata';
export const ADMIN_TIME_LABEL = 'India Standard Time (IST, UTC+05:30)';
const OFFSET_MS = 330 * 60_000;
const INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** `datetime-local` text in IST to a UTC instant; null when it is not a real date and time. */
export function istInputToIso(value: string): string | null {
  const match = INPUT.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const utc = Date.UTC(year, month - 1, day, hour, minute) - OFFSET_MS;
  const date = new Date(utc);
  const back = new Date(utc + OFFSET_MS);
  const valid = back.getUTCFullYear() === year && back.getUTCMonth() === month - 1 && back.getUTCDate() === day && back.getUTCHours() === hour && back.getUTCMinutes() === minute;
  return valid ? date.toISOString() : null;
}
/** A UTC instant as `datetime-local` text in IST. */
export function isoToIstInput(iso: string): string {
  const shifted = new Date(Date.parse(iso) + OFFSET_MS);
  return shifted.toISOString().slice(0, 16);
}
export function formatIst(iso: string): string {
  return `${new Intl.DateTimeFormat('en-IN', { timeZone: ADMIN_TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso))} IST`;
}

/** A one-line, human description of where an excerpt stands. */
export function describeState(state: EffectiveState, publishAt: string | null): string {
  if (state === 'scheduled' && publishAt) return `Scheduled for ${formatIst(publishAt)}`;
  if (state === 'published' && publishAt) return `Live since ${formatIst(publishAt)}`;
  return STATE_LABELS[state];
}
export const publicPath = (slug: string) => `/excerpts/${encodeURIComponent(slug)}`;

/** Short calendar date in IST for directory rows. */
export const listingDate = (value: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(value));
