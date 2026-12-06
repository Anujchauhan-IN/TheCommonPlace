# CLAUDE.md

Shared project instructions live in [AGENTS.md](AGENTS.md). Read and follow it in full; it is authoritative for every agent working in this repository. The only rules repeated here are the filesystem safety rules below, because breaking them destroys files.

Before each phase, read `AGENTS.md`, `project-plan.md` (frozen; edit only with explicit approval) and `PROGRESS.md`.

## Filesystem safety (permanent)
On this device `/bin/rm` (what plain `rm` runs) is a custom script that deletes **through** directory symlinks, even without `-r`. On 3 December 2026 removing a scratchpad link emptied this project's `node_modules`.

- Never create symlinks from scratchpads into live project directories.
- Never use the environment's custom `/bin/rm` for deletion, including plain `rm`, `rm -f` and `rm -rf`.
- Use BusyBox utilities explicitly for filesystem cleanup, by full path (`/bin/busybox find`, `unlink`, `rmdir`), not shell functions of the same name.
- Inspect symlinks and their targets before deleting directories. Remove a link with `/bin/busybox unlink`, with no trailing slash.
- Never recursively delete an unverified directory tree.
- Never clean a parent directory containing references to project files.
- Keep generated mockups and temporary test artifacts inside isolated directories without links to live dependencies.
