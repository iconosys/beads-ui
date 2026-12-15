# 0016. Refresher heads from the shared change-key file

## Status

Accepted. Extends 0015.

## Context

ADR 0015 made each store's read start with one `bd vc status`, so a
store whose head stood still cost one `bd` start a beat. That is still
one `bd` start per store per beat: a 90 s sample on one host on
2026-12-10 counted 57 refresher `bd vc status` children. On the same
host the ai-harness notifier reads every store on the shared Dolt
server every 15 s for its local assignment bells, and it needs more
than the head: it rings on uncommitted rows, which do not move the
head.

## Decision

- Both pollers share one file, `~/.beads/shared-server/change-keys.json`
  under the refresher's `--home`, beside the publish sweep's
  `publish-sweep.json`. Its format is `{ schema: 1, fresh_ms, stores }`,
  where `stores` is keyed by Dolt database name (a store's `prefix`) and
  each entry is `{ head, working, at }`: the HEAD commit, the working
  root hash and the epoch milliseconds at which the read began. The
  ai-harness procedure `docs/procedures/beads-store-change-keys.md`
  is the contract's other half.
- `fresh_ms` is the freshness bound. The notifier stamps it from its
  own configuration (`[producers].change_key_fresh_s`, 10 s), below both
  pollers' cadences. The refresher takes the bound from the file, keeps
  it when it writes, and treats a file without one as holding no fresh
  entry.
- At the start of a beat the refresher reads the file. A store with a
  prefix whose entry is no older than `fresh_ms` takes its head from
  the entry, with the entry's `at` as the head read's time, so `readAt`
  never claims a moment after the key was read. ADR 0015's gate then
  runs unchanged on that head.
- Every other store with a prefix is read in one
  ``bd --readonly sql "SELECT @@`<db>_head` AS h0, @@`<db>_working` AS w0, ..." --json``
  started in the first such store's directory: the server answers both
  session variables for every database it hosts. The refresher writes
  what it read to the file, keeping the newer entry of each store by
  `at`, and replaces the file whole by a rename. `--readonly` keeps bd
  from the schema probes a writable open runs.
- When that read fails, is cut short or does not answer every store,
  and for a store with no prefix, each store reads its own head with
  `bd vc status`, as in ADR 0015, and the file is left as it was.
- A wake marker's read and a board-only store's read keep their own
  `bd vc status`: a wake follows a write, which a key read before it
  cannot have seen.

## Rejected alternatives

- Changing `headsArgv` in core to also read the working root. The web
  app's `bd-node` client uses it for heads alone, and core is in the
  browser suites' scope; the refresher builds its own statement.
- A file per store, or a lock around the merge. One file is one read
  for the refresher's beat. Two writers racing can lose an entry or put
  an older one back over a newer one, but every entry left is what the
  store held at its own `at`, and a reader uses it only within the
  bound, so the race never makes a key look newer than it is.
- Gating the refresher's counts on the working root too. The board and
  count snapshots record the head commit, and ADR 0015's gate is on the
  head; the working root is in the file for the notifier.

## Consequences

With the notifier writing the file every 15 s and a 10 s bound, about
two beats in three take every head from the file and start no `bd`
for heads; the third starts one `bd --readonly sql` for every store
instead of one `bd vc status` each. With no notifier the refresher
starts one key read a beat. A host whose stores live on more than one
Dolt server would have the key read fail for the stores on other
servers, and those beats fall back to `bd vc status` per store.
