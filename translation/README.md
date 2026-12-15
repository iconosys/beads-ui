# Build the Beads UI mod

The [catalog declaration](catalog.json) covers the Beads UI entry in
[the marketplace](../.claude-plugin/marketplace.json). The compiler copies
Claude's native files with their original paths and uses the same portable
`core/src` files for the Pi binding. The parity gate compares the Claude tree
with Git object `e731e08e0c36820446a52c6aa874654bba90da05`.

From this checkout, using the compiler CLI from the harness package:

```sh
out=$(mktemp -d)
mod-translation-compiler build translation/catalog.json --catalog \
  --source-root "$PWD" --output "$out" --target claude
mod-translation-compiler build translation/catalog.json --catalog \
  --source-root "$PWD" --output "$out" --target pi --allow-incomplete
```

Append `--check` to verify a generated tree and receipt. Find the Pi package
under `$out/beads-ui/pi-development/current/pi`, with its receipt in the same
generation. The binding uses the existing Beads UI snapshot for the current
working directory. `/show-beads-ui` and `/bu` open a task view on that
snapshot: arrow keys move, Enter opens an actions menu (change status, close,
back), Escape closes. The header names the store revision (board head) the view
was loaded at, and the view reloads the snapshot after every action, keeping the
selected task. Writes use core's own pieces: `planMove` and `moveArgv` for a
status change, the close-reason reducer, `validCloseReason` and `closeArgv` for a
close, with the classes from `beads-ui.toml`, and a confirmation that names the
revision. Before a write runs, the view asks the store for its head
(`headArgv`) and refuses the write if it differs from the revision shown. A
refused write, an exit 13 from bd's `--if-status` guard and an unreachable store
each show their failure, keep the typed close reason as a draft (offered again
in the Close action), wake the host refresher when the store moved and reload the
snapshot before the next attempt. Terminal captures of every state, taken in Pi
1.4.0 against a scratch store, are in [screenshots](screenshots).

Pi 1.4.0 loads the binding and the captures above are its real output. Explicit
gaps: timeline images and mouse routing are not drawn or routed; the review
queue (core's `review.ts` verbs) is not reachable from the Pi view; outside
Pi's `tui` mode the task list falls back to a plain select with no kept
selection; the revision check and the write are two bd calls, so a writer that
lands between them is caught only by the per-task `--if-status` guard. Band
behavior, configured visibility, board, detail, comments, delete and full
refusal parity remain pending. A paired build holds Beads UI's generation while
its capability profile lacks the required evidence.
