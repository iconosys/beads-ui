---
title: "The web service crash-looped after a fast-forward added a dependency"
category: bug
tags: [bug, web, service, dependencies, npm]
status: resolved
template_version: "bug-1.0.0"
---

<!-- doc:region name="summary" kind="replaceable" -->

# The web service crash-looped after a fast-forward added a dependency

## Founding Ask Coverage

`N/A`: a defect a session found on a live host. Its spec is the outcome: the served checkout
starts after any merge, and a stale install is named instead of crashing the build.

**Status:** resolved

**Severity:** P1

**Created:** 2026-11-28

## Table of Contents

- [Founding Ask Coverage](#founding-ask-coverage)
- [Symptoms](#symptoms)
- [Environment](#environment)
- [Reproduction Steps](#reproduction-steps)
- [Root Cause Analysis](#root-cause-analysis)
- [Prior Fix Attempts](#prior-fix-attempts)
- [Fix](#fix)
  - [Decisions](#decisions)
    - [D-1: what the hook does about a server starting while it installs](#d-1-what-the-hook-does-about-a-server-starting-while-it-installs)
- [Verification](#verification)
- [Lessons Learned](#lessons-learned)

## Symptoms

The `beads-ui-web` user service on one host failed every 5 seconds for about ten hours, over
6,600 restarts at about 1.2 s of CPU each. Each start printed `building the client...`, then
`Cannot find package '@tailwindcss/vite'` from `apps/web/vite.config.ts`, and exited 1. The board
was down on that host for the whole time.

## Environment

- The host's main checkout, served by the unit `apps/web/service/beads-ui-web.service.in`
  installs, with `Restart=on-failure` and `RestartSec=5`.
- Node 24, npm workspaces, `package-lock.json` version 3.

## Reproduction Steps

1. Install a checkout with `npm ci` and start the web server from it.
2. Fast-forward the checkout over a commit that adds a dependency the client build imports
   (here `@tailwindcss/vite`, added with the icon-rail sidebar change, #131), and run no install.
3. Restart the server. `ensureClient()` sees `vite.config.ts` newer than the built client, runs
   the Vite build, and the build cannot load the new plugin. The server exits 1 and systemd starts
   it again 5 seconds later, forever.

## Root Cause Analysis

```text
a merge or fast-forward changes package-lock.json
  -> nothing installs: the repository's hooks had no post-merge stage
  -> the running server keeps its old bundle in memory, so nothing shows
  -> the next start (here a host restart) rebuilds the client because its sources are newer
  -> the build imports a package node_modules does not hold, and the start throws
  -> systemd restarts the failure every 5 seconds
```

Two gaps, either of which would have prevented it: no step reconciles `node_modules` with the
lockfile after a merge, and the start path builds without checking that its dependencies are the
ones the lockfile pins.

## Prior Fix Attempts

| # | Date | What was tried | Outcome |
|---|------|----------------|---------|
| 1 | 2026-11-28 | `npm ci` in the served checkout by hand | The next restart came up; restarts stopped climbing |

## Fix

1. **Start check.** `apps/web/server/dependencies.ts` compares `package-lock.json` with npm's own
   record of the install, the hidden lockfile npm writes inside the install folder, entry by entry.
   Optional packages are skipped, because npm leaves out the builds for other platforms, and so are
   workspace links. `cli.ts` refuses before it builds, naming the packages that differ and `npm ci`.
   Against the broken checkout the comparison named 190 entries; against a correctly installed
   checkout it names none.
2. **Post-merge hook.** `scripts/post-merge-deps.mjs` runs at the pre-commit framework's
   `post-merge` stage. When the merge changed `package-lock.json` and the checkout already has
   `node_modules`, it runs `npm ci` at the lowest CPU and IO priority; a checkout with no install is
   only told to run it. It never fails the merge, which has already happened.
   `.githooks/install.sh` now installs the `post-merge` stage.

### Decisions

#### D-1: what the hook does about a server starting while it installs

The manual recovery showed a second hazard: while `npm ci` replaced files, the server process that
systemd was starting at that moment died with `SIGBUS` and dumped core. The next start, 5 seconds
later, came up.

- (a) Stop or hold the service around the install. The hook would have to know a host's unit name
  and control it from a `git merge`, in a repository that is installed on hosts that run no
  service at all, and a merge would stop a live service.
- (b) Install into a staging folder and swap it in. With npm workspaces the install is several
  folders (the root's `node_modules` and each workspace's), linked to the workspace folders by
  path, so a swap has to move all of them together, and a start can still straddle the moves.
- (c) Chosen: install in place and rely on the supervisor. A start that overlaps the install can
  fail once; systemd starts it again 5 seconds later, and the start check refuses cleanly instead
  of crashing if the install has not finished. The cost is one failed start per lockfile change,
  and it heals itself. The hook prints what it is doing, so the failed start has an explanation in
  the merge's output.

## Verification

- [x] The served checkout after `npm ci`: the unit active, restarts no longer climbing across
  more than three minutes, `/healthz` answering 200.
- [ ] `apps/web/test/dependencies.test.ts` and `scripts/post-merge-deps.test.mjs` pass.

## Lessons Learned

- A server that builds at start turns a stale install into a crash loop the moment it restarts,
  hours after the merge that caused it. Check the inputs before the build, not after it fails.
- A merge that changes the lockfile is the moment to install. Anything later is waiting for a
  restart to find out.

<!-- /doc:region name="summary" -->
