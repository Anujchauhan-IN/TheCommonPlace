# Phase 04.4 — Autosave and working drafts

Status: **approved with corrections and implemented** (1 December 2026). The migration is not yet applied remotely; Android and authenticated verification remain.

## Save model
| Layer | Written | Effect |
| --- | --- | --- |
| Device buffer (IndexedDB) | 250ms after input and before every request | Recovery |
| Server working draft | After 1200ms idle, and by flush | Private; no revision, never public |
| Commit (**Save draft**) | Explicit; draft and unpublished only | Applies to the row, one revision, clears the working draft |
| Publication | Phase 04.5 only | Explicit |

- All states autosave to `excerpt_working_drafts`. Public and scheduled visibility reads only `excerpts`, so a working draft can never be published, including when a schedule becomes due.
- Published and scheduled excerpts: **Save draft** saves only the working draft. The commit function and the earlier database guard both reject them.
- New excerpt: the page issues the UUID. The first autosave with a passage creates a private `draft` row (provisional ID-based slug) and its working draft atomically. The first commit derives the slug unless set manually. Empty-passage work stays on the device.
- Autosave enforces size limits only; commit applies full validation.

## Server contract
- `POST /api/admin/excerpts/{id}/draft` with `save`, `discard` or `delete`: same-origin, CSRF header, 1 MiB cap, strict Zod schema, `private, no-store`.
- `GET /api/admin/session` returns the signed-in administrator ID and CSRF token.
- Commit stays a form post to the editor page, so **Save draft** works without JavaScript.
- Existing membership, AAL2 and active-session checks apply. No browser Supabase client, no service role.
- Migration `20261201040410` adds `SECURITY INVOKER` functions `admin_save_working_draft`, `admin_commit_working_draft`, `admin_discard_working_draft` and `admin_delete_new_draft`, plus the `last_mutation_id` column, a revision sequence and an index.

## Versions and idempotency
- Draft revisions come from one server sequence and are never reused. Conflicts compare the committed revision and the draft revision; device time is display only.
- Every request carries a mutation ID. Operations on one excerpt are serialized by a transaction advisory lock.
- Create and save: a repeated ID returns the stored draft; the same ID with other content is rejected.
- Commit: a receipt in `admin_activity` returns the earlier result without a second revision; the same ID with other content is rejected. Receipts follow the 365-day audit retention.
- Discard and delete succeed when repeated.

## Client behaviour
- One request in flight; only the latest content is queued. The request is stored before sending and repeated identically after a lost response or restart.
- The buffer is removed only when the acknowledged generation is still the current one.
- Indicator: Unsaved, Saving, Saved, Saved on this device, Not saved, Conflict, Sign in required, Saving paused, Open in another tab.
- **Flush:** commit, inline source creation, discard and delete wait for pending saves and do not proceed if saving fails.
- **Recovery:** unsent changes on the same server version are offered, not applied silently (applied directly for an excerpt the server has never held). Anything else is kept as a separate copy.
- **Conflict:** autosave stops. Copy the text, save it as a new draft, or open the saved version; the local copy stays until removed with confirmation.
- **Device list:** the excerpt directory, Compose and unavailable-record pages list local text, including excerpts with no server record.
- **Tabs:** a Web Lock allows one editor per excerpt. Buffer stamps and server revisions are the backstop.
- **Sessions:** limits are unchanged and there is no heartbeat. Saving resumes only after the same administrator is confirmed; every request also names that administrator.
- **Storage:** unavailable or full IndexedDB shows a warning; server saving continues.
- Upstream failures answer 503 and are retried; only a definite authentication refusal pauses saving for sign-in. Saved drafts are recycled by `admin_recycle_excerpt_draft` (migration `20261201040510`, awaiting approval).
- **Discard changes** returns a saved excerpt to its committed content. **Delete draft** moves a never-saved draft to the recycle bin with its working content. Both need confirmation. Discard is refused for a recycled excerpt, so its working text survives.

## Limits
- No offline page loading. Text is recovered when an editor page next loads.
- Device copies are unencrypted. Sign-out warns and leaves them in place.
- Autosave needs a secure context (HTTPS or localhost).
- Inline source creation is not idempotent: resubmitting after a lost response can create a second source. Source create-with-client-ID belongs to the offline phase.
- Search and duplicate detection use committed rows; a never-saved draft's row holds its first autosaved text. Autosave does not change directory ordering.
- Deleting a never-confirmed new draft while offline removes the device copy; a server copy from a lost response remains in Drafts.
- Restoring a recycled draft arrives with Phase 04.7. Discard and delete need JavaScript.
- A source referenced only by a working draft can be recycled; commit then fails and keeps the text. Phase 04.7 permanent deletion must account for this. _Later change (8 December 2026): with migration `20261208100110`, a stored draft drops recycled or permanently deleted sources, so the commit no longer fails for that reason; see `project-plan.md` section 14.4._
- `admin_save_excerpt_v2` remains callable; the application now reaches it only through commit.

## Offline phase (Phase 08.5, design not yet approved)
- Delivered before comprehensive verification. A service worker is permitted only for the offline editorial workspace.
- Reuse: client excerpt IDs, snapshot `schema: 1`, the save module, buffer store and JSON endpoint.
- Deferred: offline app shell and reading downloads; local authors, books and topics; create-with-ID source functions and ID mapping; sync queue and dependency order; conflict comparison; duplicate-source review; backup and restore; storage-persistence requests.
- Direction: sources sync before drafts; matches prompt "use existing or keep both"; sync has no path to publication or scheduling; sign-in with MFA is required; no credentials in IndexedDB; the offline shell holds no server-rendered private pages.
