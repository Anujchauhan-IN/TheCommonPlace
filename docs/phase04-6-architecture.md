# Phase 04.6 — Revision history: architecture proposal

Status: **approved and implemented** (2 December 2026). The operator approved all three decisions and added: restore verifies the replaced working text is recoverable (stored and read back) before overwriting, and aborts if it is not. Migration `20261202040710` is not yet applied.

## What exists
- `content_revisions(entity_type, entity_id, revision, snapshot, actor_id, created_at)` keeps the latest 50 per entity. Excerpt snapshots are `{excerpt: row, topic_ids}`.
- Revisions are written by explicit save, publication and state changes, and by recycling. Autosave writes only `excerpt_working_drafts`, so autosaves never reach history. This stays true.
- `admin_activity` holds an audit row per operation; its `metadata` carries `operation`, `revision` and the mutation or operation identifier for commits and publication.

## Requirements (operator, 2 December 2026)
1. A clearly visible **Version history** button on the excerpt editor toolbar and on the private excerpt detail page. Never under Technical details or the publication menu.
2. Each entry shows the version number, date and time in IST (explicit label), the action type, and **View**, **Compare** and **Restore**.
3. Restore opens a private working copy in the editor. It never changes public content and never destroys existing unsaved work.
4. Autosaves create no history. An explicit save creates a revision only when content changed.

## Proposal
**Routes** (private, `no-store`, administrator-only): `/admin/excerpts/{id}/history` (list), `/history/{revision}` (read-only view), `/history/compare?from=&to=` (two versions, or a version against the current working copy).

**Action type.** One additive migration adds a nullable `action` column to `content_revisions` and new `create or replace` versions of the commit and publication functions that set it (`created`, `saved`, `published`, `scheduled`, `rescheduled`, `scheduled content updated`, `changes published`, `unpublished`, `returned to draft`, `recycled`, `restored`). Existing rows keep NULL and display as "Saved"; where an audit row with the same revision exists the label is derived from it. Applied migrations are not edited.

**Meaningful revisions.** Commit and publication compare the new content with the current row (all content fields and topics). Identical content creates no revision and no revision-number bump; the call still succeeds. State-only changes (publish, unpublish, schedule) remain revisions because they alter public meaning.

**Restore.** `admin_restore_excerpt_revision(id, revision, base, draft, operation_id)` runs under the per-excerpt lock with the same revision, draft-revision and idempotency checks as publication. It writes the chosen version into the private working draft, maps it to snapshot schema 1 and returns the new draft version. It does not touch the `excerpts` row, topics or publication state, and it records an audit receipt (not a revision). A restored version that references a recycled source keeps the reference and shows "Unavailable record"; publication still refuses it.
- If a working draft already exists the person confirms first. The current working text is kept as a device copy using the existing kept-copy mechanism before it is replaced, and the confirmation says so. If the copy cannot be stored the restore does not proceed. Nothing is overwritten silently.
- The editor then opens the restored text as ordinary unsaved work: autosave, conflict handling and explicit publication apply unchanged.

**Compare.** Server-rendered, escaped text: a paragraph-level diff of the passage plus a field list for title, classification, sources, topics, reference fields, context and SEO. Added, removed and unchanged are marked by text labels as well as colour.

**Access and safety.** Membership, AAL2 and active session on every read and restore; history reads go through existing authenticated RLS on `content_revisions`. Raw revision numbers leave routine listings and edit forms, but remain in the history interface and in the optimistic-concurrency checks.

## Tests and verification
Rollback SQL script (no-op saves, action labels, restore atomicity, retries, unauthorized callers, public row unchanged), unit tests for the diff and action labels, browser tests for button visibility on editor and detail pages at 320–1280px, restore confirmation and device-copy preservation, and an Android checklist.

## Decisions requested
1. Approve the additive `action` column and updated functions.
2. Approve "restore keeps the replaced working text as a device copy" (alternative: refuse restore while a working draft exists).
3. Approve skipping a revision for identical explicit saves.
