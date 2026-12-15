# 0015. Refresher counts gated on the store's head

## Status

Accepted. Extended by 0016, which takes the head from the shared
change-key file while it is fresh.

## Context

The refresher (`plugins/beads-ui/refresher/refresher.mjs`) counted every
store on every beat (`BEAT_MS`, 60 s): one `bd count --by-assignee` per
counted status and one per done window, for each store, whether or not
the store had changed. The board path already read the store's Dolt
head first and kept its snapshot while the head stood still. On a host
with 12 stores and one done window that is 48 `bd` starts a beat for
the counts alone, and every start costs the shared Dolt server its
per-invocation schema probes. A 180 s sample on one such host found the
refresher behind 56% of all `bd` processes (BU-u48).

## Decision

- Each store read starts with one `bd vc status` (`readHead`). When the
  head is the commit the last good counts were read at, the status
  counts are kept and only the entry's `readAt` moves, to the moment
  the head read began. `readAt` on a store entry therefore means "when
  these counts were last known to match the store". The band's
  after-write check (`seenWrite` in `hooks/tally.ts`) compares it with
  the write time, and taking the head read's start keeps a write that
  lands during the beat from looking counted.
- When the head moved, the head could not be read, or the last counts
  failed, every count is read as before, so a store that cannot be read
  fails with the same error it did before this change.
- The done windows age with the clock alone, so a store whose head
  stands still has them counted again on their own cadence,
  `DONE_REFRESH_MS` = 10 minutes (`--done-ms` for tests), or at once
  when a session asks for a window the kept counts lack. Ten minutes is
  under 1% of the default 24 h window, so a closed issue leaves the
  band's done count at most ten minutes late, and a quiet store costs
  one done read per window every ten beats instead of every beat.
- A store whose board a pane reads passes the same head result to
  `readBoard`, so one head read per store per beat serves both paths.
  Board-only stores and the review join still read their own head.
- The head and the time of the last done count live beside the counts
  in the refresher's memory only. The published snapshot's shape does
  not change, and a refresher that takes over counts every store once
  before it starts keeping counts.

## Rejected alternatives

- Counting the done windows again only when the head moves. A store
  nobody writes to would keep an issue closed 30 hours ago in its 24 h
  count until the next write, so the count would be wrong without
  limit.
- A cadence scaled to each window (for example a twenty-fourth of it).
  It is exact in proportion for short windows, but it adds a per-window
  schedule for windows the grammar allows down to one minute, where it
  would count again on every beat anyway. One constant is simpler, and
  the default window is the one that matters.
- A separate `checkedAt` on each store entry, as board entries have.
  It would change the snapshot schema and the band's reader for no
  gain: with the head unchanged the kept counts are the counts a read
  would give, so moving `readAt` is accurate.

## Consequences

For 12 stores of which one moved, a beat runs 12 head reads and 4
counts (one done window) instead of 48 counts: 16 `bd` starts, and 27
on the beat where the done windows fall due. Averaged over the
ten-minute cadence that is about 17 a beat. A Dolt write that does not
move the head would leave its counts unread until the next move or the
band's own read after the write; the board path already depends on the
same property.
