# Run the web app locally

The beads-ui web app serves a Board, a Backlog, a Roadmap, Analytics, Sessions and an Issue
detail view over every Beads store on your machine whose repository is on your allowlist, from a
Node server on your own machine; Roadmap, Analytics and Sessions read one store at a time. It
reads and writes through `bd`, so it needs `bd` on your `PATH` and at least one repository with a
`.beads` store. To run it in a container instead, see [Docker Compose](#docker-compose).

## Set up once

In a checkout of this repository:

```sh
npm ci
```

Then give your host the two tables the server needs, in your own
`$XDG_CONFIG_HOME/beads-ui/beads-ui.toml` (or `~/.config/beads-ui/beads-ui.toml`). The server reads
them from that file only, never from a repository's `beads-ui.toml`, so a repository can never
widen what your host accepts or shows. A sample to copy, with your own repository names:

```toml
[hosts]
allow_repos = ["my-repo", "my-org/my-other-repo"]   # the repositories this host may show

[auth]
hosts = ["127.0.0.1", "localhost"]            # Host values accepted
origins = ["http://127.0.0.1:4810"]           # where your browser opens the app
dispatch_identities = ["you@example.com"]     # tailnet logins that may dispatch
receiver_token = "state:receiver-tokens.json"
mcp_token = "state:mcp-token"
configured_user = "you"
signing_key = "state:dispatch-signing-key"
signing_key_id = "host-a-20261109"
trusted_keys = "state:trusted-dispatch-keys.json"
```

An `allow_repos` entry names a repository in one of three ways:

| Entry | Names |
|---|---|
| `my-repo` | The repository called `my-repo`: the last segment of its `origin` remote, or its directory's name when it has no remote |
| `my-org/my-repo` | The repository whose `origin` remote ends `my-org/my-repo` (a `host/owner/name` entry works too); a repository with no remote never matches it |
| `/path/to/my-repo` or `~/my-repo` | The repository at that directory (its main working tree) |

Two different repositories never share an identity: the server knows a repository by its
normalized `origin` remote, or by its directory where it has none, so a linked worktree counts as
its repository. When one entry names more than one repository on the host (two clones called
`my-repo` with different owners, say), the server opens none of them through it and the health
line names the entry; name the owner or the path instead.

The mobile review feed adds a second check beside the allowlist, so a client's store listed by
mistake still never reaches the feed:

```toml
[hosts]
allow_repos = ["my-repo", "my-org/my-other-repo"]
tenant = "personal"                              # this deployment's tenant
other_tenant_remotes = ["github.com/client-org/*"]   # remotes that belong to other tenants
```

A pattern is a remote's host and path segments, matched from the start and case folded, with `*`
matching any run of characters inside one segment, so `github.com/client-org/*` and
`github.com/client-org` both cover every repository of that organisation. The feed reads no store
whose `origin` remote matches a pattern, even when it is allowlisted, and the health line counts
the refusals without naming the store. With `tenant` missing or malformed the feed reads no store
at all and the health line says why. A repository with no remote matches no pattern. The Board and
Review still read through the allowlist alone.

A `state:` value names a file in the server's state directory,
`$XDG_STATE_HOME/beads-ui/web/` (or `~/.local/state/beads-ui/web/`). The first start generates
the host admin secret in `.admin-key`, the MCP token and an empty receiver token map there, each
mode 0600.

The dispatch signing key is generated too. When the `state:` file `signing_key` names does not
exist at server start, the server writes a new Ed25519 PKCS #8 PEM there, created with mode
0600, publishes its public key under `signing_key_id`, and prints one line naming the key id
(never the key). To bring your own key instead, put it there before the first start:

```sh
openssl genpkey -algorithm ed25519 -out ~/.local/state/beads-ui/web/dispatch-signing-key
chmod 600 ~/.local/state/beads-ui/web/dispatch-signing-key
```

The server reads the key on every signature. A key file that exists is never overwritten: one
that cannot be read, has a mode wider than 0600 or does not parse leaves the server starting and
serving, printing `dispatches cannot be signed` with the reason, and refusing every new dispatch.
It reads the key only from a `state:` reference; a `secret-store:` reference is reported that way
too, and nothing is generated for it.

## Run it

Run the one command, from any directory:

```sh
node /path/to/beads-ui/apps/web/bin/beads-ui-web.mjs
```

The server reads the stores of your host: every store the host's store inventory lists,
`~/.beads/shared-server/publish-sweep.json` (ai-harness's `bd_publish_sweep.py` writes it;
without it there are none), and the store of the directory you started in. It opens each one
whose repository is on `[hosts] allow_repos` and no other. It prints the stores it opened and the address it serves,
such as `beads-ui web: my-repo, my-org/my-other-repo at http://127.0.0.1:4810/`. To run it by
name from any directory, link it once from the checkout with `npm link --workspace apps/web`, then
run `beads-ui-web`.

Open the address it prints in your browser to reach the Board.

| Flag | What it does |
|---|---|
| `--port <n>` | Serves on port `n`; `0` picks a free port. The default is 4810, or `[web] port` |
| `--open` | Opens the Board in this host's browser |
| `--help` | Prints the usage |

Run the receiver token command on the server's host as its user:

| Command | What it does |
|---|---|
| `beads-ui-web issue-receiver-token <host>` | Issues `<host>`'s receiver token, printed once; it replaces any earlier one |

The first run, and the first run after a change to the client's sources, builds the client
before it serves. Measured on a 16-core host at a load average near 50 (2026-11-09): with a
current build the Board showed its cards 5.0 seconds after the command started; with a rebuild,
9.8 seconds. The end-to-end suite holds the Board to 10 seconds times the test time scale
(`apps/web/e2e/run.spec.ts`; [Test it](#test-it)).

The build runs as its own Node process, and the server waits for it to exit. The build takes
close to 1 GiB while it runs, and that memory goes back to the host when it ends. When the server
ran the build itself, it kept about 1.1 GiB after the build, and the host moved most of it to
swap. `node scripts/measure-web-start-memory.mjs` starts the server in a capped systemd user scope
with a stale client, loads the Board once and prints the scope's memory figures. It fails when
the server holds 400 MiB or more.

The server defaults to `127.0.0.1` and refuses a non-loopback `[web] host` setting. It also
refuses to start if required `[auth]` values are missing or invalid, or a credential file is
unreadable or has permissions other than 0600. For remote access, use
[tailnet-only Tailscale Serve](web-access.md). Ctrl+C stops the server.

A store whose repository is not on `[hosts] allow_repos` stays closed: the server runs no `bd`
command against it, and the health line counts it without naming it. When no store is open, or
the list cannot be read, the server still starts but opens no store, and the Board says why.
When the directory it started in is listed but bd finds no store there, it refuses to start. The
list and the inventory are read again on every request, so adding a repository opens its store
without a restart.

## Run it as a service

Deploy the app's `webapp.toml` with the host's tailnet-app-kit binding. The kit generates
the `beads.service` user unit and its health timer, configures the `/beads` Serve route,
and updates the portal registry. The binding supplies the port and the path to the checkout's
installed executable. Enable linger for the user so the service starts at boot. Read the service
log with `journalctl --user -u beads.service`.

For an existing install, retire the legacy service and its update timer during the cutover.
The previous service must release the bound port before the kit-managed service starts.
The `install-service` command now exits with a message pointing to the binding.

From the checkout root, use the kit's Vitest reporter for the repository conformance receipt.
Set `binding` to the host's binding file and `machine` to its binding name.

```sh
tailnet-app-kit check --repo --dir apps/web --binding "$binding" --machine "$machine" \
  --test-command 'npm test -- --reporter=default --reporter=@tailnet-app-kit/core/vitest-reporter'
```

A served checkout must keep its dependencies in step with `package-lock.json`. At start the server
compares the lockfile with npm's record of the install (the hidden lockfile npm writes inside the
install folder), and
refuses, naming the packages that differ and `npm ci`, before it builds the client: a merge that
adds a dependency used to reach the build, which could not load it, and systemd restarted that
failure every 5 seconds until someone ran `npm ci`. Optional packages are not compared, since npm
skips the ones built for another platform. The `post-merge` hook keeps that from happening on a
fast-forward: when a merge changed `package-lock.json` in a checkout that already has
`node_modules`, it runs `npm ci` at the lowest CPU and IO priority, and the next restart comes up.
A checkout with no `node_modules` is only told to run `npm ci`. `bash .githooks/install.sh`
installs the hook along with the others.

To reach the server from another machine, see [Reach the web app from another machine](web-access.md).

### Redeploy when main advances

Use `beads-ui-web update [--port <n>]` from the main checkout to validate and advance it. The checkout must be clean and on `main`. The updater fetches `origin main`,
then proceeds only if local main can fast-forward. It installs the candidate's dependencies in a
temporary detached worktree and starts the candidate there with isolated web state and a free
loopback port. The candidate must build its client and answer `/healthz` with HTTP 200 and its
revision before the updater advances main or restarts the service.

After the fast-forward, the updater runs `npm ci` in main if the lockfile changed, restarts the
web service, waits for `/healthz`, and runs the checks from `beads-ui-web doctor`. Use
`beads-ui-web doctor [--port <n>]` from the main checkout to verify the active systemd unit,
loopback listener, served revision, tailnet-only Tailscale Serve mount at `/beads`, and Funnel
status. Doctor returns a nonzero status if any check fails, including when Tailscale is unavailable.
The listener check waits for the health probe first, and says `no listener on port <n>` when
nothing listens there. On a host reached without Tailscale, set `[web] tailscale_serve = false` in
your own file: doctor then reports the Serve check as `SKIP`, and also the Funnel check when no
`tailscale` binary is installed. With a binary present it still fails a public Funnel. A `SKIP`
does not fail doctor or the update. Both commands default to `[web] port` or 4810 when called by
hand.

Update records the old revision, new revision, result, and UTC time in `update.log` in the web
state directory. If a dependency install or restart fails after main advances, repair the
reported failure and restart the service.

## Live updates

While a page has an event stream or recently polled for state, the server polls every open store's Dolt
head, every `refresh_seconds` (read before each poll), and reads again only the stores whose head
moved; then it pushes one `change` event naming them
on `/api/events`, and the open page reads its view again. Stores on one Dolt sql-server answer in
one query (`bd sql "SELECT @@<db>_head, ..."`), so a host whose stores share a server costs one
`bd` process per poll; an embedded store answers alone, with `bd vc status`. A store's board read
is kept until its head moves, and any write through the server drops every kept read. The server clears its feed cache when the last stream closes and fallback polling has stopped.

When the heads cannot be read, the server keeps what it last read, pushes a `stale` event with the
time it first failed, and retries after 1, 2, 4 seconds and so on up to
`max_backoff_seconds`. The page marks the data stale until the feed recovers.

All the app's tabs in one browser share one event stream: the tab holding a Web Lock opens it and
passes each event to the others over a BroadcastChannel. When that tab closes, the browser grants
the lock to another open tab, which opens the stream at once. A browser without either API gives
each tab its own stream. While the stream is down, its tab reads `/api/state` at the declaration's
`poll_interval_seconds`. A new state version refreshes the visible data. A successful stream
reconnect stops the fallback. The page also refreshes on focus and when you press Refresh.

## Use it

- The sidebar on the left holds Projects, the store picker and the views, in two groups: Project
  views (Board, Backlog, Sprints, Roadmap, Analytics) and Work coordination (Review, Queue,
  Sessions).
  Its toggle at the left of the top bar, or Ctrl+B (Cmd+B on a Mac) outside a text field,
  collapses it to a rail of icons, each named in a tooltip, and expands it again; the browser
  remembers the choice for the app's path. Under 1024 px wide or on a touch screen, the sidebar is
  a panel the toggle opens over the page, and choosing a view closes it.
- The top bar stays one row at every width and zoom level. It holds the sidebar toggle, Search,
  the live-updates notice, Refresh, the time of the last read and the Account menu. Refresh and
  the time move into the More menu when they do not fit; the toggle, Search and Account stay.
- Search, Ctrl+K (Cmd+K) or typing while Search has focus opens one field over the views, the
  stores, the palette's commands and the issues the page has loaded, each issue with its store.
  It says which stores it searched, and says so again when nothing matches.
- The Account menu says how access works (no sign-in; your tailnet decides who reaches the
  server) and holds Appearance and Help. Help opens Search, turns the single-key shortcuts on or
  off and links to this guide.
- Projects lists what this deployment can show: an All stores entry and each open store with
  links to its views, each link carrying the store in its URL; the Review entry and each held
  item with its store, host and session; and each session, with work queue liveness or as a Beads
  assignee with liveness unavailable. A held item the detail page cannot open links to Review.
  Each source (Beads stores, held review, work queue sessions) shows whether it is ready, empty,
  partial, unavailable, stale with the time of its last good read, or not configured, and Read
  again reads them all again. The filter narrows stores, held items and sessions.
- With no store chosen, the Board and the Backlog show every open store's issues, and each card
  and row names its repository. The store picker in the sidebar narrows the view to one store,
  and the choice is in the URL (`?store=my-repo`), so a narrowed view can be shared or reloaded.
  A store that cannot be read is named in an alert with its error, and the others still show.
- An issue is addressed by its store and its id, so the same id in two stores is two cards, and
  every write goes to the issue's own store.
- The Board has one column per status `bd statuses` reports, grouped by category. Drag a card to
  another column to change its status. Every card also has a Move to button with the other
  statuses, so nothing needs a drag (WCAG 2.2, 2.5.7).
- When you move a card to Closed, choose a reason class and add an explanation. The picker
  starts with `done: `. A card held by a work-queue session must be closed by its holder with
  a reason.
- To reorder, drag a card above or below another in its own column, or pick Up one place or Down
  one place in its Move to menu. The card gets a `metadata.rank` key between its new neighbours,
  and no other card is renumbered. Rank is on by default in the web app; set
  `[views] rank = false` to keep sorted columns.
- The Backlog lists the open issues by priority, then rank, then age, and writes each row's
  status and priority in place.
- A card's title opens its detail. A read that fails says which `bd` call failed and why, never
  an empty field.
- Ctrl+K, or Cmd+K on a Mac, opens the command palette. Select a card first, then run Move to a
  status to move it without a drag. The palette also goes to every view.
- Roadmap draws the store's epics and milestones with Frappe Gantt, each placed by its due date
  as a bar from its start (a sprint's `sprint.starts_at`, else when work started, else when it
  was created) to its due date, filled by the share of its children, or a sprint's members, that
  are done. A `blocks` dependency between two of them is a solid line, a parent-child one dashed.
  Epics and milestones with no due date are listed under the chart; a dependency with an end
  among them is counted, not drawn. Click a bar for its detail.
- Analytics draws throughput per week, cycle time with the average of the last five done,
  cumulative flow by status category, a count-based burndown of the current sprint and aging work
  in progress, all from `bd history --events`; each chart's numbers are under its Data toggle.
  Pick 4 to 52 weeks and the sprint. A sprint is the `sprint:<name>` label on its members and a
  `Sprint <name>` milestone with a due date and `sprint.starts_at` in its metadata; without both
  dates the burndown says which is missing. Where a cost export is configured, a table gives each
  issue closed with a session id (`bd close --session <id>`) its session's cost and tokens.
- Sessions lists every session with its state, current task, last heartbeat and claim age when
  `[queue] url` names the work queue. Without it the view lists the store's assignees and says
  liveness is unavailable, since only the queue's registry knows whether a session is alive.
- Review lists every held item, blocked task and in-progress task in three sections, Answer,
  Unblock and Prompt, each by priority, then impact, then age. The filters above the list (epic,
  goal, type, size, owner and repository) are in the URL, so a filtered queue can be shared or
  reloaded. J and K move through the list; on a phone one item shows at a time, and Back to the
  list, or U, returns to it.
- A held decision is an option card with the recommended option chosen. Enter takes it, or a
  number key takes that option, and a five-second window follows in which Escape or Undo takes
  it back; then the answer goes to the session holding the item. Without option cards the item's
  body shows with a box for a typed answer. Tick several decisions and pick Approve
  recommendations to answer each with its recommendation, after a confirm that lists them.
- A blocked task takes a resolution and, optionally, a next-step prompt for the same session.
- Every Review item and every task's detail has a composer: Write a prompt opens it, `/` offers
  the work queue's skills, Enter is a new line and Queue prompt sends. Text that looks like a
  credential is refused, naming the kind of credential, never the text. A sent prompt shows its
  session's liveness, its delivery state and the session's response, each with where it comes
  from.
- Single-key shortcuts are on. Turn them off in the command palette or under Keyboard shortcuts
  on the Review page, where each command's key can be changed too; Ctrl and Cmd shortcuts keep
  working with them off.
- Sprints has a picker of the backlog and every open sprint (`?sprint=sprint:<name>` in the URL)
  and shows the chosen one's issues as a board or as a list. Move an issue between the backlog
  and a sprint by dragging it onto a picker entry, from its Move to menu, or from the command
  palette; the move writes the `sprint:<name>` label and drops any other sprint label.
- On a card or a list row, the priority is a picker written in place, and the owner is a button
  that opens the sessions an owner change may name: the work queue's live sessions on an allowed
  repository, or the store's assignees without a queue, narrowed by `[handoff] receivers`. An
  unclaimed task's owner is written at once; a task a session has claimed (assigned and
  `in_progress`) is not reassigned, and a notice says its holder must hand it over. The issue's
  detail has the same owner picker. A list row reorders by drag or by its Up and Down buttons,
  among the rows of its own priority.
- Queue lists every open task, in the work queue's order where `[queue] url` is set and otherwise
  by priority, then rank, then age, and says which order it shows. Blocked only shows the blocked
  tasks, each with what blocks it: its open `blocks` dependencies, or its newest comment for a
  task in the blocked status. The epic, goal, type, size, owner and repository filters are in the
  URL, so a filtered queue can be shared.
- A held item's detail (`/held?path=<item path>`, the path `review` prints) shows its whole body
  and, for a decision with structured options, its option cards above the body.
- Descriptions, comments and held bodies are drawn as Markdown with no raw HTML; a link keeps only
  an http, https or mailto URL, or a link to a heading on the same page.

Analytics reads `bd history --events` for each issue that is open or was closed in the window
and has been updated inside it, four at a time, and keeps each issue's events until its
`updated_at` moves. An issue untouched since before the window has no event inside it, so its
own `created_at`, `started_at` and `closed_at` carry it and no history is read. A history read
that fails is named above the charts, and that issue's own dates stand in for its events.

Every write is guarded: a status move runs `bd update --status <to> --if-status <shown>`, and a
priority or rank write carries the same `--if-status` guard. When another actor changed the
issue first, bd exits 13 and writes nothing; the card goes back to where it was, a conflict toast
says what happened, and the card is read again. A rank write reads both neighbours again just
before it writes, and refuses with a conflict when either was reordered or moved in the meantime,
so the new key always lies between them.

## The work queue

Where `[queue] url` names a work queue (ai-core's queue service), the Sessions view reads its
registry and a status move on a task the queue holds a lease on goes through the queue instead of
`bd`: `POST /api/queue/tasks/{repo}/{task_id}/status` with the shown status as
`expected_status`. The queue answers that it took the request, and writes Beads when the owning
session's bridge runs, so a toast says the move was requested. When the queue's status for the
task is no longer the shown one, the queue refuses with 409 and the toast names the status it
holds. A task with no lease writes through `bd` as above. If the queue cannot be read, the move
writes through `bd` and a toast says the lease was not checked, and Sessions falls back to the
store's assignees with the failed read named.

Set `[queue]` in your own `beads-ui.toml`, beside `[hosts]`: the server reads it from that file
alone, never a repository's, since the queue it names takes this host's status writes. Every
session and task row the queue returns passes `[hosts] allow_repos` before Sessions shows it, and
the rows it hides are counted in the health line without naming their repositories.

The queue keys each store by its repository's bare name: the last segment of the `allow_repos`
entry that opened the store (`name`, `owner/name` and a path all give `name`), unless
`[queue] repo` says otherwise. The queue answers on loopback with no authentication, so point
`url` at a queue on this machine.

## Hosted sessions

Below the Sessions table, a Hosted sessions panel shows the AI sessions that run on a hosted
provider and report their own status. The server runs `[hosted_status] command` with
`snapshot --json` (default `["hosted-status"]`) and reads its `hosted-status-snapshot/1` output.
Each row shows the session, its surface, whether it is reporting (`fresh`, `stale`, `missing`,
`overdue`, `paused`, `unavailable` or `suspended`), the report's age, the last reported work,
the current activity, the blocker classes and the next check. Every value is the session's own
report, rendered as plain text. A task shows only when the snapshot says its controller verified
the assignment, and it stays informational: the tracker's state is authoritative. When the
command is missing, fails, times out or prints no snapshot, the panel says hosted status is
unavailable and why, and the rest of the view works as before. The server only reads the
snapshot; it never prompts or writes to a hosted session.

## Configuration

The server reads `beads-ui.toml` on every request: the repository's own file first, else
`$XDG_CONFIG_HOME/beads-ui/beads-ui.toml` (or `~/.config/beads-ui/beads-ui.toml`). The port is read
once, at start. `[auth]`, `[hosts]` and `[queue]` come from the user's file alone (Set up once);
`[auth]` is read at start, `[hosts]` and `[queue]` on every request. A `[web]` key in seconds takes
a positive number up to 2147483.647, the longest delay a Node timer holds; a value outside that
range is named on stderr and the default is used.

The default close reason classes are `done`, `superseded`, `duplicate`, `stale` and `rejected`.
Replace them with `[close_reasons] classes` in the same file. If your installation runs a Beads
close guard, choose classes that it accepts.

```toml
[web]
port = 4810            # --port overrides it
host = "127.0.0.1"     # loopback only
base_path = "/beads"   # the path the app is mounted under, such as behind app-portal; "/" unset
bd_queue_wait_seconds = 60  # how long a bd call waits for its store's earlier calls; read at each call
bd_call_timeout_seconds = 10  # how long one bd call may run before it answers a timeout; read at each call
service_probe_timeout_seconds = 60   # how long update waits for /healthz
service_probe_interval_seconds = 1   # the wait between its probes; read when it runs
tailscale_serve = true # in your own file only; false on a host doctor should not check for Serve

[views]
rank = true            # the web app's default; false keeps columns sorted
soft_wip_limit = { in_progress = 5 }

[close_reasons]
classes = ["done", "superseded", "duplicate", "stale", "rejected"]

[stores.default]
refresh_seconds = 10   # how often the server polls the stores' heads, and the fallback re-read

[queue]                # in your own file only
url = ""               # empty: no work queue; else its base URL, such as http://127.0.0.1:<port>
repo = "my-repo"       # this store's name in the queue; the repository's name when unset

[analytics]
cost_export = ""       # an OTLP JSON Lines file of Claude Code's metrics; empty shows no cost

[handoff]              # in your own file only
receivers = ["team-*"] # the session names an owner change may pick; `*` matches any run

[review]               # in your own file only
command = ["held_cli.py"]   # the held store's tool, for a held item's detail

[hosted_status]        # in your own file only
command = ["hosted-status"] # run with `snapshot --json` for the Hosted sessions panel
```

`[handoff]`, `[review]`, `[hosted_status]` and `[web] tailscale_serve` come from your own file
alone, as `[queue]` does: a repository's file cannot widen who receives its tasks, name a command
for the server to run, or turn off a doctor check. Without `[handoff] receivers`, every live session the queue's registry holds may be picked. Without
`[review] command`, a held item's detail says held items are not read.

Every response carries a Content Security Policy: scripts only from the server's own origin, so
no inline script runs, and Trusted Types required for every script sink. The app's default
Trusted Types policy passes HTML through DOMPurify and refuses every script and script URL.

`cost_export` is a file an OpenTelemetry Collector's file exporter writes from Claude Code's
`claude_code.cost.usage` and `claude_code.token.usage` metrics, which carry `session.id`. A
relative path is read from the directory of the `beads-ui.toml` that names it. Delta and
cumulative temporality both read correctly. A session that closed several issues shows its whole
cost on each, with the count beside its id.

## Dispatches and the receiver API

A dispatch is a signed prompt for one session on one host (the web app design, Data Model). The
server keeps dispatches in the work queue's prompt store when `[queue] url` is set in your own
`beads-ui.toml`, and in a local append-only journal in its state directory otherwise:

```toml
[queue]
url = "http://127.0.0.1:<queue port>"   # the work queue; leave the table out for the local store

[dispatch]
record = "queue"                        # optional: "queue" needs [queue] url; "local" ignores it
```

Either way the body lives in the state directory's `bodies/`, never in the queue or a backup.
When the target posts `acted` or `failed`, or the dispatch passes its `expires_at` (24 hours after
it was written), the server deletes the body and appends a tombstone, keeping the record and its
receipts. Expiry runs at every receiver request and every 30 seconds.

A dispatch is written only for a task whose repository is on the target host's published
allowlist, `[hosts.<host>] allow_repos` in your `beads-ui.toml`, read at call time, and is one of
this server's open stores, named as the board names it; any other is refused with nothing stored.

The server publishes two files in its state directory, brought up to date at start and every 30
seconds:

| File | What it holds | Who reads it |
|---|---|---|
| `published-dispatch-keys.json` | This host's public signing keys as a trusted-keys map: `{"version": 1, "keys": [{"key_id", "public_key", "not_before", "not_after", "revoked"}]}` | Each receiving host's installer, which merges it into that host's trusted keys |
| `published-allowlist.json` | This host's `[hosts] allow_repos`: `{"version": 1, "allow_repos": [...]}`, or an empty list with `unreadable` and the reason | The servers that dispatch to this host, for their `[hosts.<this host>]` |

To rotate the signing key, write the new key to a new state file, then point `signing_key` at it
and give it a new `signing_key_id` (`<host>-<yyyymmdd>`). The next sweep, or the next signature,
whichever comes first, publishes the new key before anything is signed with it, and marks the old
key valid for 24 more hours; the old key leaves the file after that. A key id names one key for
its whole life: a key id already published for another key is refused.

Each receiving host gets its own token from `beads-ui-web issue-receiver-token <host>` and calls
these routes with `Authorization: Bearer <token>`:

| Route | Answer |
|---|---|
| `GET /api/receiver/v1/dispatches?session=<s>` | 200 `{"dispatches": [...]}`: the outstanding records, without bodies, addressed to the token's host and session `s` |
| `GET /api/receiver/v1/dispatches/<id>/body?session=<s>` | 200, the body's exact bytes as `text/plain; charset=utf-8`, for the dispatch's own host and session, while the task's repository is on the requesting host's allowlist |
| `POST /api/receiver/v1/dispatches/<id>/receipts` | JSON `{"session", "state": "taken" or "acted" or "failed", "reason"}`; 204 once recorded, for the dispatch's own host and session and a move its state allows |

Every refusal is a 404 with an empty body, whatever its cause: no token, a token this host never
issued, another host's token, another session, an unknown id, a malformed receipt. A store the
server cannot reach, such as a work queue that is down, is an empty 503, which the receiving
client retries at its next boundary instead of dropping its receipt.

## The Review queue's settings

The Review view reads the held store through the same `[review] command` the mod reads (the
held tool's `review`, `options` and `show` verbs, each run with no shell and a 20-second
timeout), and reaches a task's owning session through its assignee. Both come from your own
`beads-ui.toml`, read on every request:

```toml
[review]
command = ["held_cli.py"]               # the held store's tool; unset, the view lists tasks only

[dispatch]
host = "host-b"                         # this host's name as receivers know it, for an owner named with no host
unblock_command = ["bd-unblock"]        # what the server runs to unblock a task no session owns
```

A task's dispatch goes to its assignee: at the host the assignee names (`worker@host-b`), else
the host the work queue's session registry has it on, else `[dispatch] host`; with none of them
the write is refused and says so. A held item's dispatch goes to the session that holds it, at
the machine the item names. A one-key answer is recorded as each decision's option letter and
label, then the line `Chosen with a control in the beads-ui Review queue, not typed: the option
letter above is the answer.`; a typed answer is recorded exactly as typed. The answer
dispatch's body is JSON, `{"version": 1, "item": {"store", "relpath", "path"}, "answer"}`, and
an unblock's is `{"version": 1, "resolution", "to": "in_progress"}`; a prompt's body is its text.
Every dispatch is mirrored as a bd comment on its task naming the dispatch id, and in this phase
it is delivered when the receiving session next lists its dispatches through the receiver API.

An unblock's next-step prompt waits in `dispatch-follow-ups.json` in the state directory and is
sent to the same session once the unblock is acted on; when the unblock fails or expires it is
dropped with the reason, and its text is deleted either way. A task with no assignee is unblocked
by the server itself: it writes the resolution as a bd comment, then runs
`<unblock_command> <id> --to in_progress --why <resolution>` in the task's store, and a refusal
is shown with its exit code.

## The API

The app API, health endpoint and receipt endpoint answer JSON. With `[web] base_path` set, every
route and page is also served under that path (`/beads/api/board`), and a request with the path
already stripped, as `tailscale serve` sends it, is served the same. The kit adds its security
headers, including `Cache-Control: no-store` and a same-origin framing policy. An API error body is `{ "error": { "kind", "message",
"source", "exitCode" } }`, where `source` names what failed, such as `bd list`.

Every request must carry a Host on `[auth] hosts`. Protected routes require the credential for
their path:

| Path | Credential |
|---|---|
| `/api/receiver/v1/...` | `Authorization: Bearer <the receiving host's token>`; every refusal is an empty 404 |
| `/api/mcp/v1/...` | `Authorization: Bearer <the MCP token>`; the MCP server's task reads and writes, drafts and dispatches ([mcp-app-install.md](mcp-app-install.md)) |
| `/api/admin/v1/...` | The host's admin key, derived from the state directory's `.admin-key` file |
| `/healthz` | None; it answers only whether the server is healthy |
| everything else, the app's pages included | None; loopback or tailnet access and the Host allowlist govern browser access |

A browser write (any method but GET and HEAD) also needs the `X-Beads-UI` header and
`Sec-Fetch-Site: same-origin`; with no `Sec-Fetch-Site`, its `Origin` must equal an
`[auth] origins` entry. Each browser write is recorded, with any `Tailscale-User-Login` identity,
in `writes.jsonl` in the state directory. A dispatch route also refuses a request whose
`Tailscale-User-Login` is not on `[auth] dispatch_identities`.

An issue route names its store with `?store=<repository>`, the repository as the board names it.
With one store open the parameter may be left out; with several, a write without it is refused
with a 400, and a request naming a store that is not open with a 404. `GET /api/issues/:id`
without it reads the id in every open store: one store holding it answers as if named, two or
more answer 409 `several-stores` with their `repositories`, and none answers 404. The issue page
does the same for a link without its store: it adds the store to the URL, offers a link to each
store holding the id, or says no open store holds it.

| Route | What it does |
|---|---|
| `GET /api/board[?store=]` | Every open store's statuses and issues, or one store's, each issue with its `repository`; `reads` gives each store's issue count or its error, and the call-time settings follow. Only when every store failed is the reply itself the failure |
| `GET /api/health` | Whether the allowlist reads, which stores are open, and how many stores and rows it hid, never naming them |
| `GET /api/events` | The browser's Server-Sent Events stream: `change` (`{ "stores", "asOf" }`, the stores whose head moved) and `stale` (`{ "since", "message", "retryInMs" }`) |
| `GET /api/state` | Cached change-feed version and read timestamp for polling. HTTP 503 includes the stale message while a dependency is down |
| `GET /healthz` or `GET /health` | No credential. The response includes the app, revision and status. HTTP 503 reports the degraded dependency |
| `GET /api/issues/:id?store=` | One issue, its comments and its `repository` |
| `POST /api/issues/:id/status?store=` | `{ "to", "shown" }`: the guarded status write; 409 on exit 13. With `"to": "closed"` it also requires `"reason"` and uses the close route. Other moves on a leased task return 202 with `"via": "queue"`, or the queue's 409 |
| `POST /api/issues/:id/close?store=` | `{ "reason": "done: verified the fix", "shown": "in_progress" }`. The reason is required and an invalid one returns 400 with the configured classes. When supplied, `shown` is checked before the close and a mismatch returns 409. The MCP-authenticated equivalent is `POST /api/mcp/v1/issues/:id/close` |
| `POST /api/issues/:id/priority?store=` | `{ "priority", "shown" }`: priority, guarded by the shown status |
| `POST /api/issues/:id/rank?store=` | `{ "shown", "above", "below", "aboveStore", "belowStore" }`: a rank key between the two neighbours, each read in its own store (the card's unless named); 409 when either moved before the write; 422 names a malformed neighbour |
| `GET /api/roadmap?store=` | The Roadmap's bars, dependency lines and undated epics and milestones |
| `GET /api/analytics?weeks=&sprint=&store=` | The charts' data for `weeks` (1 to 52, default 12) and the named sprint, else the current one; `histories.failed` names each failed `bd history` read and `histories.skipped` counts the issues untouched since before the window; `cost` is the cost section |
| `GET /api/sessions?store=` | The Sessions view, from the work queue or the store's assignees; `queueError` names a failed queue read |
| `GET /api/hosted-status` | The Hosted sessions panel: `view` is `available` with `generatedAt` and `rows`, or `unavailable` with its `reason`; always 200 |
| `GET /api/review` | The Review queue: `held` (the open, current held items the allowlist permits, each with its joined issue, or the failed read with its exit code, or why none are read), `options` (the options command's output for those items), and every open store's blocked and in-progress `tasks` |
| `GET /api/review/body?path=` | A held item's Markdown body through the held tool's `show`; only for an item the Review queue holds |
| `POST /api/dispatch/prompt` | `{ "repo", "task", "text" }` or `{ "item", "text" }`: a prompt to the task's owner or the item's holder; 201 with the dispatch |
| `POST /api/dispatch/answer` | `{ "item", "choices": [{ "decision", "key" }] }` or `{ "item", "text" }`: an answer to the item's holder; 201 with the dispatch and the exact answer text |
| `POST /api/dispatch/unblock` | `{ "repo", "task", "resolution", "followUp" }`: an unblock dispatch to the task's owner (201), or the server's own unblock for a task with no owner (200, `"via": "server"`) |
| `GET /api/dispatch/:id` | The dispatch's three indicators, `liveness`, `delivery` and `response`, each with its `source`, and an unblock's `followUp` |
| `GET /api/dispatch/skills` | The work queue's skill catalog, for the composer's typeahead |
| `POST /api/issues/:id/sprint?store=` | `{ "to", "from", "shown" }`, each of `to` and `from` `backlog` or `sprint:<name>`: the sprint label, guarded by the shown status; 409 when the status or the sprint moved first |
| `POST /api/issues/:id/owner?store=` | `{ "to", "shown", "status" }`: an unclaimed task's assignee, guarded by the shown assignee and status; 400 for a session the handoff rule does not allow; 409 `handoff-required` for a claimed task, with nothing written |
| `POST /api/issues/:id/list-rank?store=` | `{ "shown", "priority", "above", "below", "aboveStore", "belowStore" }`: a list row's rank key between its neighbours of the same priority; 409 when one moved first |
| `GET /api/owners?store=` | The owner picker's sessions, with their `source` and the `rule` that narrowed them; `queueError` names a failed registry read |
| `GET /api/queue-view[?blocked=1]` | The Queue view's rows across every open store, each with its blockers, and the `order` they are in |
| `GET /api/held/item?path=` | A held item `review` lists in an open store: its `body`, its `options` and the read errors of each |
| `GET /api/projects` | The Projects page: `stores` (each open store's `selector`, `name`, read `status` and `views` with route targets), `aggregate`, `sources` (each with `status`, `configured`, `lastSuccess` and `message`) and `resources` (the Review entry, held items, queue sessions or Beads assignees, each with a route `target`) |

## Docker Compose

The repository's `docker-compose.yml` runs the web app in a container with `bd` 1.3.4. It keeps
the checkout it serves, with that checkout's `.beads` Dolt state, on the `beads-ui-work` volume
at `/work`, and the host's `beads-ui.toml` with the server's credentials on the `beads-ui-home`
volume:

```sh
docker compose up --build -d                                    # a new, empty store
BEADS_UI_REPO=https://example.com/you/repo.git docker compose up --build -d   # or clone one
```

On its first start an empty volume gets the clone of `BEADS_UI_REPO` when set, else a new
repository, and `bd init` when the checkout has no `.beads`; a host `beads-ui.toml` is written
that allows that one repository (`work`) with the `[auth]` table above. Every later start serves
what the volumes hold, so issues, the checkout, its Dolt history and the settings survive
`docker compose restart` and `docker compose down`; only `docker compose down --volumes` deletes
them. Run `bd` against the same store with `docker compose exec web bd list`.

The server binds `127.0.0.1` only, so the container uses the host's network and the app answers
on the host's loopback, `http://127.0.0.1:4810/` unless `BEADS_UI_PORT` says otherwise, and on no
other address. This needs a Linux Docker host, or Docker Desktop with host networking turned on.

## Test it

```sh
npm run e2e:install -w apps/web   # once: apps/web/e2e's own install, the harness library and Chromium
npm test                          # the Vitest suites, the web server suite included
npm run test:e2e                  # the Playwright specs, in full
```

`apps/web/e2e/` is its own install root, outside the npm workspaces, because it alone depends on the
private frontend test harness library; `npm run test:e2e` checks that install first and names the
fix when it is missing, then type-checks the specs (`tsc -p e2e`) and runs the smoke tier. The sweep
and budget tiers (`npx fth run --tier sweep` in `apps/web/e2e/`) run only on the hosts named in
`FTH_HEAVY_HOSTS` (comma-separated); started on any other host they stop before booting anything and
print `FTH_HEAVY_ROUTE`, the way to ask such a host to run them. Both are read from the environment;
with `FTH_HEAVY_HOSTS` unset, no host runs them.

The Playwright specs under `apps/web/e2e/` run the Board, Backlog, Issue detail, palette,
Roadmap, Analytics, Sessions, Sprints and Queue specs at 1280 px with a mouse and at 390 px on a touch screen; the
pointer drags run at 1280 px and the touch Move to menu at 390 px. The app shell's spec
(`apps/web/e2e/shell.spec.ts`) opens its own browser windows instead: a 1470 by 956 laptop window
at 100%, 200% and 400% zoom, 1280 and 1920 px desktops, a 390 px phone and 1280 px at 500% zoom
(256 px), and checks at each that the top bar is one row, that Search and Account stay in it,
that Refresh and the time are in the bar or the More menu and that the sidebar collapses and
expands. A keyboard test checks the bar's focus order and control names.
`apps/web/e2e/app-shell.spec.ts` covers the sidebar's rail, preview, pin and drawer, and the
navigation under both mount paths, Search across stores and the Account and More menus. Each
Playwright worker starts
one server on a temporary store made with `bd init`. Before each test it waits until the server
runs no `bd` call, puts the store, the config file, the write log and
the server's HOME back as they were after the start, then waits again and checks that nothing
changed meanwhile, so a test sees no other test's issues or config. A test that leaves
the server stopped or busy, or leaves any other server state behind (a dispatch, a draft, an
owner handoff), gets the next test a fresh server (`apps/web/e2e/fixtures.ts`). The Vitest suites
under `apps/web/test/` start the server in the test process, one per file or per test as each suite
needs. Their stores come from one store the run makes with `bd init`
and copies for each suite, renamed to the suite's prefix; when that image, or the copy, differs
from what the image held when it was made, the store is made with `bd init` instead (`apps/web/test/store.ts`, its global setup in
`apps/web/test/global-setup.ts`). Every command a suite or spec starts for a store or a served host
(`bd`, `git`, `beads-ui-web`) runs without the repository variables git exports to its hooks
(`GIT_DIR`, `GIT_INDEX_FILE` and the rest, `apps/web/test/exec.ts`), and the Vitest global setup
clears them for the whole run, so neither a store made while a hook runs nor an in-process server
ever reads the hook's repository. A spec that needs its own options starts its own server with
`serve()`; the store registry's spec (`stores.spec.ts`) serves several stores from a private home's
store inventory that way. The change feed's suite
(`apps/web/test/heads-feed.test.ts`) also starts its own Dolt sql-server on a free loopback port,
when `dolt` is on `PATH`, to read two stores' heads in one query; without `dolt` that case is
skipped and the embedded-store cases still run. The work-queue cases run against an
in-process queue that answers the queue service's routes with its shapes
(`apps/web/test/queue-fake.ts`); to also read a live queue, run the server suite with
`BEADS_UI_LIVE_QUEUE_URL` set to its URL.

One setting bounds how many test processes a run starts: `BEADS_UI_TEST_JOBS`, a whole number
from 1 to 2, default 1 when unset. It sets turbo's `--concurrency` (test tasks at once, the mod's
loop and the script tests among them), each Vitest config's `maxWorkers`, Playwright's `workers` and how many mod test files
`scripts/plugin-test.mjs` runs at once (one by one at 1). The bounds multiply: turbo runs up to
`BEADS_UI_TEST_JOBS` tasks and each runs up to `BEADS_UI_TEST_JOBS` workers, so one run
starts at most `BEADS_UI_TEST_JOBS` squared test workers, 1 by default and 4 at the maximum of 2.
That counts the workers, not what a test itself starts: a web server suite's `bd` calls, or a script
test's own fixture runs of turbo and of the loop.
A value outside 1 to 2 fails the run before any test starts.

```sh
BEADS_UI_TEST_JOBS=2 npm test     # a faster run on a quiet host, at most 4 test processes
```

A second setting is the time scale every suite's deadlines are multiplied by, owned by
`scripts/time-scale.mjs`. It is measured when a deadline is set: the host's one-minute load
average over its core count, 1 on a host with no more runnable tasks than cores, 3 on a host
running three times as many, and at most 10. An idle host so keeps every deadline as written, and
a starved one gets proportionally more time. `BEADS_UI_TIME_SCALE`, a positive number, replaces
the measurement: 1 runs with the deadlines as written, and a value that is not a positive number
fails the run before any test starts.

What it multiplies:

- Playwright: the test timeout (90 seconds) and expect timeout (35 seconds), the time a started
  `beads-ui-web` has to print its URL (60 seconds) and to exit after SIGTERM (30 seconds), each
  spec's own `test.setTimeout` and `timeout` options, and the time-to-Board bound in `run.spec.ts`
  (`apps/web/e2e/budget.ts` re-exports the scale).
- Vitest: each package's `testTimeout` and `hookTimeout`, the `[web] bd_call_timeout_seconds`
  the web server suites write into their config (30 seconds, `apps/web/test/auth-env.ts`), and a
  suite's own waits such as the refresher suite's `until()` deadline (20 seconds).
- The mod's `claude plugin test` loop: a mod test has no `process.env` and no Node API, so
  `scripts/plugin-test.mjs` writes the scale it reads into the mod folder's gitignored
  `time-scale.generated.ts` before each file runs, and the hooks kit
  (`plugins/beads-ui/hooks/tests/kit.ts`) multiplies its 20-second default and each test's own
  `timeoutMs` by it. Run the hooks tests through the loop (`npm run test:mod -w plugins/beads-ui`),
  which writes that file first.

Two kinds of wait are not scaled: a pause a spec makes on purpose, such as waiting out the app's
10-second poll or an undo window, and a bound the app itself promises, such as the feed handing
over to another tab within one poll interval. A test that asserts a timing property keeps its
assertion; only the budget it is measured against grows.

A spec that never becomes ready still fails, only later, and Playwright's `retries` stays at 0, so
no failure passes on a second attempt.

```sh
npm run test:e2e                          # deadlines scaled by the measured load
BEADS_UI_TIME_SCALE=1 npm run test:e2e    # the deadlines as written
BEADS_UI_TIME_SCALE=4 git push            # a fixed scale for every pre-push suite
```

`npm test` runs turbo over three tasks: every package's `test` (its Vitest suite), the mod's
`test:mod` (its `claude plugin test` loop) and the root's `test:scripts` (the script tests).
`npm run test:commit` runs the same but `test:mod`, and `npm run test:push` only `test:mod` and
`test:scripts`.

The pre-commit test hook runs `npm run test:commit`, never the mod's `claude plugin test` loop or
the Playwright specs, and skips
a commit whose staged paths are all under `docs/` or end in `.md`; any other staged path, a
deleted or renamed one included, runs it. It runs with `BEADS_UI_TEST_SCOPE=commit`, which turbo
passes to each package: under it `apps/web`'s Vitest config leaves out every suite that imports the
server (`../server/server.ts`) or a store factory (`./store.ts`, `./host-stores.ts`) and runs the
rest. Any other value fails the run before turbo starts; unset, every suite runs. The pre-push
hooks run every Vitest suite, the web server suites and the ones that read documentation included
(`test-gate` runs `npx vitest run` with `BEADS_UI_TEST_SCOPE` cleared), then the mod's
`claude plugin test` loop and the script tests (`mod-and-script-tests` runs `npm run test:push`,
turbo's `test:mod` and `//#test:scripts` tasks, with `BEADS_UI_TEST_SCOPE` cleared), and then the
Playwright specs in full (`npm run test:e2e`), so no push skips them.
