# Demo recordings

Two short recordings of beads-ui at work on a demo Beads store.

- [beads-ui-terminal.webm](beads-ui-terminal.webm): the Claude Code plugin. The band above the
  prompt lists the blocked task, then every task, then its overview. `/bu` opens the pane, where
  the blocked task's Detail moves it to in progress and adds a comment, and the band's counts
  follow. The pane ends on the Board.
- [beads-ui-web.webm](beads-ui-web.webm): the web app. A card is dragged to in progress on the
  Board, a task is moved from the backlog into sprint `s1` on Sprints and shows on the sprint's
  board, then the Roadmap and Analytics, with the sprint's burndown, read the same store.

## How they are made

`node scripts/record-demo.mjs` makes both again from nothing and writes them here. It creates a
store called `demo` in a new temporary directory and gives Claude Code and the web server their
own HOME there, so no account, store or setting of yours is read or shown.

The terminal recording is the real Claude Code, loaded with `--plugin-dir plugins/beads-ui` and
driven by keys in a private tmux server. The script captures the screen several times a second
and draws each capture as an image. It blanks one part of the screen: Claude Code's welcome
header, which names the model and the directory the session runs in. The web recording is
Playwright's video of the web app, with a dot drawn where the pointer is. Before it writes
either file, the script fails if a frame or the page shows the temporary directory, your home
directory, the host name or your user name.

It needs `claude`, `bd`, `tmux`, `ffmpeg` with libvpx-vp9 and `npm run e2e:install -w apps/web`.
Claude Code has to start without a sign-in from a fresh HOME. Amazon Bedrock or Google Vertex
settings in the environment are passed to it for that; no prompt is sent to the model.
