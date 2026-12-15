# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and releases use
[semantic versioning](https://semver.org/spec/v2.0.0.html). While the major version is 0, a minor
release may add a subsystem and may change interfaces; a patch release only fixes defects and
documentation.

## [Unreleased]

### Changed

- `beads_close` now requires a `reason` such as `done: verified the fix`. The web close API
  returns HTTP 400 with the configured reason classes when the reason is missing or invalid.
  The web board asks for a class and explanation before closing a card.
### Added

- `docs/recording/`: two short recordings on a demo store, one of the band and the pane in
  Claude Code and one of the web app, and `scripts/record-demo.mjs`, which makes both again in a
  temporary directory. The project README and the plugin README link to them.

### Fixed

- The host refresher no longer starts one `bd vc status` per store on every beat. It takes each
  store's head from `~/.beads/shared-server/change-keys.json`, which the ai-harness notifier
  writes every 15 seconds, while the entry is fresh (10 seconds by the file's own bound), and
  otherwise reads every store's head and working root in one `bd --readonly sql`, which it writes
  back to the file. A failed read falls back to `bd vc status` per store, and a read after a
  session's write still reads the store directly (ADR 0016). A 90 second sample on one host
  counted 57 head reads before.
- The pane no longer reads the whole store every 10 seconds while the host refresher is running
  but cannot serve it. On an overloaded Dolt server the refresher's head read timed out, every
  pane fell back to its own full read, and seven sessions made about one full-store list a second
  against that same server. The pane now doubles the gap between its own reads, from
  `refresh_seconds` up to the new `backoff_max_seconds` (300 by default), until a current snapshot
  returns. A store skipped for its size, a host with no refresher, the read when the pane opens
  and the read after a write are unchanged. The refresher's head read also gets 20 seconds
  instead of the counts' 8, so a slow answer still keeps an unchanged store's snapshot current.
- The host refresher reads each Beads database once a beat, however many linked worktrees open a
  pane on it. Each worktree's board used to run its own `bd vc status` and its own three board
  reads, so five ai-harness worktrees with a pane open cost 20 bd starts a beat on the largest
  store. Under that load the reads missed the beat's deadline, the boards went stale, and every
  pane fell back to reading bd itself. Now the worktrees share the main tree's head read and one
  set of board reads: 3 bd starts for those five boards, and each still gets its own file.
- The web server no longer keeps about 1 GiB of memory after a start that rebuilds the client.
  The start ran the Vite build inside the server, and the build's native memory stayed in the
  process for its whole life, mostly in swap. The build now runs as its own process. Measured
  after a rebuilding start and one Board load, the server's peak resident memory went from
  1130 MiB to 172 MiB.
- A card's "Move to" and owner buttons now have screen-reader names that start with the text
  they show (WCAG 2.5.3, Label in Name), so a voice-control user can say what they see. "Move
  to" is named "Move to, <id>", and the owner button "<owner or Unassigned>. Change owner of
  <id>". The shell's axe scan now covers the Board columns too.

## [0.28.2]

### Fixed

- The host refresher no longer counts every store on every beat. It reads each store's Dolt head
  first and counts the store again only when the head moved; while the head stands still it keeps
  the counts and counts the done windows again every 10 minutes, so a closed issue still leaves
  them. For 12 stores of which one changed, a beat now starts 16 `bd` processes instead of 48.

## [0.26.7]

### Fixed

- The band counts only the session's own beads when the session was started by a typed
  `claude -r <name>` instead of `ai c`. Such a session has no `CLAUDE_CODE_TASK_LIST_ID`, so the
  band took it for an unnamed session and counted every owner's beads. It now takes the name
  Claude Code recorded for the session in `~/.claude/sessions/<pid>.json` (or under
  `CLAUDE_CONFIG_DIR`), found by the session id in the transcript path `$.session.info` gives, when
  the person gave that name. A made-up name, two records that disagree, or a refused
  `$.session.info` leave the session unnamed, as before; `CLAUDE_CODE_TASK_LIST_ID` still wins.
- The band and `/bu` work in a copy of the mod that no `session.start` reached. Every bind used
  to sit in the `session.start` hook, so a copy loaded into a session already running drew no
  band, and `/bu` answered "beads-ui could not open its pane". The copy now binds on whichever
  reaches it first: `session.start`, the band's first draw or the command, reading the session's
  directory from `$.session.cwd` when no `session.start` gave it. The bind runs once per copy, so
  a later or a repeated `session.start` registers no command twice and binds nothing again.

## [0.26.5]

### Fixed

- `claude plugin validate --strict` reports no TS5097 warning on Claude Code 2.1.323 and later.
  Validate type-checks a mod's TypeScript with compiler options that do not allow an import path
  ending in `.ts`, so the mod's relative imports now name the `.js` file, as Claude Code's mod
  docs do (`import { name } from './file.js'`); Claude Code and Vitest load the `.ts` source for
  it. The web app, the terminal app, the MCP server and the host refresher run the core under
  Node's type stripping, which does not make that mapping, so each registers a resolve hook that
  does.
- The validate allow-list no longer accepts the TS5097 warning, so a `.ts` import that comes back
  fails the commit hook instead of passing as an expected warning.

## [0.26.3]

### Added

- `docs/worked-uses.md`: three walk-throughs of real tasks, two in the plugin (unblocking a task
  from the band, and filing, fixing and closing a bug from the pane) and one in the web app
  (planning a sprint). The plugin README and the project README link to it.

## [0.26.2]

### Changed

- The plugin's display name is now "beads-ui for Claude Code", in the plugin manifest and in its
  marketplace entry, so a listing tells it apart from the separate beads-ui web UI for Beads.
- The plugin has its own README, `plugins/beads-ui/README.md`: what it does, how to install and
  use it, and the output of `claude plugin validate`.

## [0.26.1]

### Fixed

- A `[web]` seconds setting above 2147483.647 (the longest delay a Node timer holds) is now named
  on stderr and its default is used. Before, such a value fired after about 1 ms, so a large
  `service_probe_interval_seconds` made `install-service --enable` poll `/healthz` in a tight
  loop.

## [0.26.0]

### Added

- `beads-ui-web install-service --enable` writes the unit, enables and starts it (restarting it
  when it already runs), and waits until `/healthz` answers 200. It exits 1 with the last probe
  error and the `journalctl` command when the probe times out, and refuses, before writing
  anything, while a transient unit of the same name is live. The `[web]` keys
  `service_probe_timeout_seconds` and `service_probe_interval_seconds` set the probe's wait.
- The beads-ui MCP server, for Claude Code and Claude Desktop over stdio (Phase W4 of the web app
  design). It lists, shows, creates, closes and changes the status of tasks, and reads the ready
  list, all through the web server, which still holds the store allowlist and the signing key. On
  a host that shows MCP Apps, its board view shows a prompt a model drafted, with a Confirm
  control, and a prompt you type there is sent only after a "Send this prompt?" step. See
  [MCP server setup](docs/procedures/mcp-app-install.md).
- MCP routes on the web server under `/api/mcp/v1/`, taking the MCP token alone. A prompt a model
  asks for is stored as a draft and nothing is sent until you confirm it; the MCP App's own Send
  and the web app's composer go through the same prompt path to the dispatch ladder. Each dispatch
  request carries a request id the server accepts once.
- Drafts in the Review view: a prompt drafted through the MCP server waits there with its text and
  is sent only when you press "Confirm and send". The row then names the dispatch and its target;
  a refusal is named and the draft stays confirmable.

### Fixed

- The web server runs one store's bd calls one at a time, so a call's 10-second timeout covers
  only its own run, not the calls queued ahead of it. A call waits for its store's earlier calls
  for at most a bounded time read from the config at each call, and a read whose request was
  abandoned before it started is dropped.
- A failed read of one issue names its store at once, rather than only after the board read
  finishes.
- A shown receipt that arrives while its carrier command is still exiting marks every dispatch of
  that event shown, so none of them is tried again through the next rung.

## [0.25.0]

### Added

- The web app delivers what you send without keeping sessions awake to poll (Phase W2 of the web
  app design). A prompt, answer or unblock goes to the owning session as addressed Agent Mail,
  then as Buzz and git-inbox pointers, then through the host's own prompt-injection and mod-submit
  commands where the host names them; the session's next tool call or turn end stays the floor.
  Dispatches inside one coalescing window share one notice, a per-session hourly cap holds the
  rest and says so, and a kill switch read at call time stops new sends. While a host's automatic
  wakes are off the mail is still sent and the composer says "waiting: automatic wakes off".
- Changing the owner of a claimed task sends its holder a receiver-first handoff request. The task
  shows "handoff sent", "taken" and "handoff complete" only from the holder's own progress
  reports, and "complete" only after its verify step exits 0. A holder the fleet's liveness check
  proves gone has its claim released through the force path, and the new owner gets a pointer to
  the task. When liveness cannot be read, nothing is reassigned and a retry is offered.
- Goal arming: a prompt, and an answer or unblock with next-step text, asks the receiving session
  to start a goal when none is active, unless you clear that in the composer. A goal paused for a
  usage limit holds new dispatches until it is reported active or its recorded window ends, and
  "deliver now" sends one at once.
- Three receiver API routes for the receiving host: `dispatches/<id>/shown`,
  `dispatches/<id>/progress` and `sessions/goal`.

## [0.24.0]

### Added

- First tagged release. The mod already had a version in `plugin.json`; from here each version
  that reaches `main` also gets a `v` tag and a GitHub Release.
