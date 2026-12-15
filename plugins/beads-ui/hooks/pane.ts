import type { Elements, RenderElement, RenderNode, Timer } from "claude-code";

import {
  type ActionContext,
  asOf,
  BACKLOG_PAGE_SIZE,
  type BacklogView,
  BOARD_PAGE_LIMIT,
  type BoardEntry,
  type BoardEvent,
  type BoardState,
  type BoardView,
  backlogView,
  boardFileName,
  boardPath,
  boardReadArgvs,
  boardView,
  CARD_FRAME_COLUMNS,
  CLOSED_STATUS,
  COMMANDS,
  type Comment,
  clockStamp,
  commentAddArgv,
  commentsArgv,
  commentsView,
  createArgv,
  DEFAULT_BAND_SETTINGS,
  DEFAULT_CONFIG,
  DEFAULT_REVIEW_FILTER,
  DEFAULT_SORT,
  type DetailState,
  DIRECT_GLYPH,
  describeFilterError,
  detailView,
  type EditableField,
  EMPTY_FILTER_STATE,
  editArgv,
  FILTER_KEYS,
  type FilterState,
  footerHints,
  glyphOf,
  groupLayout,
  gutterColumns,
  historyArgv,
  type ImageVerdict,
  INDICATOR_ROW_PREFIX,
  INDICATORS,
  INITIAL_BOARD_STATE,
  type IndicatorRead,
  type Issue,
  indicatorRead,
  initialReviewFilter,
  isCollapseRule,
  isFirstmate,
  isPanelMode,
  isRefresherToken,
  isShort,
  isSurfaceSetting,
  LEASE_FILE,
  legendOf,
  MAX_SHOWN,
  MEDIUM_COLUMNS,
  type MenuView,
  menuView,
  type NavLayout,
  navLayout,
  nextOf,
  nextSort,
  nextSwimlaneMode,
  openDetail,
  openReviewIndex,
  PARTIAL_GLYPH,
  type PanelView,
  type PendingDisplayId,
  type PlannedView,
  panelActions,
  parseBdComments,
  parseBdCreatedId,
  parseBdHistoryEvents,
  parseBdList,
  parseBdReady,
  parseBdShow,
  parseBdStatuses,
  parseBoardSnapshot,
  parseCommentDraft,
  parseFieldEdit,
  parseFileLease,
  parseIssueRows,
  parseQuickAdd,
  parseShownCount,
  parseSnapshot,
  parseSort,
  parseStatusesJson,
  parseSwimlaneMode,
  parseTaskMessage,
  pendingDisplayIdStep,
  planDisplayId,
  planMove,
  plannedText,
  REVIEW_FILTER_KEYS,
  REVIEW_GROUPS,
  REVIEW_LIST_PAGE_ITEMS,
  REVIEW_MENU_COMMAND,
  REVIEW_SORTS,
  type ResolvedConfig,
  type ReviewFilterState,
  type ReviewGroup,
  type ReviewListView,
  type ReviewScope,
  type ReviewSort,
  readPendingDisplayIds,
  readyArgv,
  reduceBoard,
  reduceDetail,
  refresherRunning,
  resolveConfig,
  resolveGlyphs,
  resolveTheme,
  reviewListView,
  reviewSection,
  SECTION_COLUMNS,
  SECTION_ROWS,
  SHORT_ROWS,
  SNAPSHOT_FILE,
  type SortSpec,
  SPACE,
  STALE_MS,
  STATUS_CATEGORIES,
  type StoreResolution,
  SURFACE_ROW_PREFIX,
  type SurfaceId,
  type SurfaceRow,
  type SwimlaneMode,
  scopedItems,
  settingsView,
  showArgv,
  showsTasks,
  slugBudgets,
  snapshotFileName,
  sortLabel,
  stateDirOf,
  statusesArgv,
  stepPage,
  storeLabel,
  submitFilter,
  submitReviewFilter,
  surfaceOf,
  type TaskClientProps,
  type TaskListView,
  TIMELINE_TYPES,
  type Token,
  taskClientProps,
  taskListView,
  textWidth,
  timelineLayout,
  timelinePicture,
  timelinePlacement,
  timelineReadArgvs,
  timelineView,
  truncate,
  type UndoClose,
  undoArgv,
  undoForMove,
  undoView,
  withIndicatorsTable,
  withPanelTable,
  withSurfacesTable,
} from "../core/src/index.js";
import type { BandSettingsPanel } from "./bandSettings.js";
import { actionBar } from "./components/actions.js";
import {
  paneSurface,
  type RasterElement,
  type Surface,
  type SurfacePicture,
  type TasksRegion,
} from "./components/adapters.js";
import { type BacklogColumns, backlog } from "./components/backlog.js";
import { board } from "./components/board.js";
import { detail } from "./components/detail.js";
import { field } from "./components/elements.js";
import { emptyState, errorState, headerBar, readingState, section } from "./components/frame.js";
import { type HelpPart, help } from "./components/help.js";
import {
  enabledIndicators,
  gutterFor,
  gutterSpans,
  indicatorOn,
  LEGEND_TITLE,
  legendLines,
  reviewItemsOf,
  setIndicatorSwitches,
  setReviewIndex,
} from "./components/indicators.js";
import {
  colorOf,
  glyphText,
  setAscii,
  setTheme,
  styledUi,
  themeOverrides,
  weight,
} from "./components/look.js";
import { drawMenu, menuColumns, menuRows } from "./components/menu.js";
import { navFrame } from "./components/nav.js";
import { type ViewEntry, ViewRegistry } from "./components/registry.js";
import { ANSWER_KEY, reviewList, reviewReader } from "./components/review.js";
import { drawSettings, settingsOptionRoom } from "./components/settings.js";
import {
  rowControlColumns,
  TASKS_CLIENT_KEY,
  type TaskListClient,
  taskList,
} from "./components/tasks.js";
import { timeline } from "./components/timeline.js";
import { fitted, windowed } from "./components/window.js";
import type { Host } from "./host.js";
import { PanelSettingsState } from "./panel.js";
import { ReviewFeed, ReviewReader } from "./review.js";
import type { StoreResolver } from "./store.js";

export const PANE_ID = "beads";
export const PANE_TITLE = "Beads";

/**
 * Claude Code places a pane nobody asked for only from UNASKED_COLUMNS terminal columns, and from
 * NARROW_COLUMNS once the person has opened it; below that it holds the open unplaced.
 */
export const UNASKED_COLUMNS = 144;
export const NARROW_COLUMNS = 110;
/** The toast when Claude Code holds the session-start open unplaced (T-2B.7, D-32). */
export const NARROW_TEXT = `beads-ui did not open its task panel: Claude Code opens a pane nobody asked for from ${UNASKED_COLUMNS} terminal columns, or ${NARROW_COLUMNS} once you have opened it. Widen the terminal or run /bu.`;
/** The one toast when Claude Code's task panel is retired and panel.mode is native (D-32 point 3). */
export const NO_PANEL_TEXT =
  "No task panel is enabled: Claude Code's task panel is retired here and beads-ui's panel.mode is native. Set Panel mode to beads in the pane's Settings (/bu, then 6), or mode = \"beads\" under [panel] in beads-ui.toml.";

/** Where the view preferences live in `$.store`. Issue data is never stored. */
export const PREFS_KEY = "view";
/**
 * Where display ids minted for a created issue wait in `$.store` until their write succeeds, so
 * a pane reopen or a new session retries the same id instead of leaving the issue without one.
 */
export const PENDING_IDS_KEY = "pending-display-ids";
/**
 * Where each session's Mine or All choice lives in `$.store` (D-29), by session name, so one
 * session's choice never changes another's default.
 */
export const SCOPE_KEY = "view-scope";

/** Mine draws the issues assigned to the session; All draws every issue (D-29). */
export type Scope = "mine" | "all";

/** The body the pane asks for, docked and inline; the person's own size wins. */
const WANTED_COLUMNS = 80;
const WANTED_ROWS = 24;

/** At short height, the rows the nav, the header, the toolbar and the list's summary take. */
const SHORT_CHROME_ROWS = 6;
/** In the band's overview, the rows the list's count, its two edges and its "+M more" take. */
const BAND_LIST_CHROME_ROWS = 4;
/**
 * The most task rows the Tasks view draws at once: Claude Code keeps only a tree's first 100,000
 * characters, so a longer list draws a window of rows that follows the focus. 80, not the 100 it
 * was before each row's two buttons drew in the clickable affordance (T-2C.14).
 */
export const TASK_WINDOW_ROWS = 80;
/**
 * The rows the Timeline's chrome takes besides the nav: the header, the toolbar, the footer, and
 * the view's count, axis, above, undated heading and below lines.
 */
const TIMELINE_CHROME_ROWS = 9;

const READ_TIMEOUT_MS = 8_000;
/** What `$.process.run` keeps of each pipe: 4194304 bytes. */
const RUN_OUTPUT_LIMIT = "4 MiB";
const WRITE_TIMEOUT_MS = 15_000;

/** The built-in views the nav opens (T-2B.1); Sprint is planned and never opens. */
export type Tab = Exclude<PanelView, PlannedView>;
/** D-28: tab 3 is the Sprint view Phase 2 builds; until then pressing it says so and stays put. */
export const SPRINT_PLANNED_TEXT = plannedText("sprint");
/** The view the pane opens on when no view was kept (T-2B.2): the task panel. */
export const DEFAULT_TAB: Tab = "tasks";
/** The issue types a Detail's Type list offers, with every type the store's issues carry. */
export const ISSUE_TYPES: readonly string[] = ["task", "bug", "feature", "epic", "chore"];

/** What the pane is drawn into: its body's width and rows, and where it sits (T-1B.9). */
export interface PaneFrame {
  width: number;
  placement: string;
  bodyRows?: number;
  /** The props' own bodyColumns, which pick the nav's tier (T-2B.1); `width` when not given. */
  bodyColumns?: number;
}

/** The elements the pane draws with: every surface but mobile has them all. */
export type PaneUi = Pick<
  Elements["terminal"],
  "Box" | "Text" | "Button" | "Input" | "Select" | "Markdown" | "Code"
>;

/**
 * The task list's Client (T-2B.5) where the surface has one, and the terminal's Raster (T-2B.9):
 * register.ts names the Client's module, since Claude Code reads it off the hooks module's source.
 */
export type { RasterElement, TasksRegion };

export interface Prefs {
  /** The open view's id; `tab`, which held 0.4.0's board-first tab, is no longer read. */
  view: string;
  filter: string;
  swimlane: SwimlaneMode;
  sort: string;
}

type RunResult =
  | { ok: true; exitCode: 0; stdout: string; stderr: string }
  | { ok: false; exitCode: number | null; stdout: string; stderr: string; message: string };

type Ran = RunResult & {
  /** The directory bd ran in: the store a write landed in, whatever the pane reads by now. */
  dir: string;
};

/** A `hint` notice names what to do next, so the next action that succeeds clears it. */
type Notice = { text: string; token: Token; hint?: true };

/** The Review view's lines besides its items on the band: heading, controls, filter, pager. */
const REVIEW_CHROME_ROWS = 4;
const REVIEW_SCOPE_HINT =
  "the Review view lists the items this session holds and those about issues it owns; the firstmate lists its pair's";
const FOCUS_HINT = "focus a card first: Tab moves between cards";
const TASK_FOCUS_HINT = "focus a task first: Tab or the arrows move between tasks";
const BAND_TASK_HINT = "press a card's detail button, or a task's row, to open it here";
const BAND_NEW_HINT = "type a title in the New field above";
/**
 * How focus reaches the pane and leaves it, and how to close and reopen it (D-27, T-1B.6): the
 * help draws these lines, and README.md and docs/procedures/mod-install.md carry the same.
 */
export const USAGE_LINES: readonly string[] = [
  `Focus enters the pane: Ctrl+X then Tab (again for the next pane, then back to the prompt), a click on it (fullscreen rendering), or the band's pane button, [${glyphOf("pane.open")}] right after the band's text (click it, or Ctrl+X then Tab to the band and Enter).`,
  "Focus leaves: Esc returns it to the prompt and closes the pane.",
  `Close: Esc, Ctrl+X then X, the band's [${glyphOf("pane.close")}] button (drawn beside [${glyphOf("pane.open")}] while the pane is open), or /bu (also /show-beads-ui).`,
  `Reopen: /bu, the band's [${glyphOf("pane.open")}] button, or a key chord bound to command:bu in ~/.claude/keybindings.json, such as this one for Meta+B:`,
];
export const KEYBINDINGS_BLOCK = `{
  "bindings": [
    {
      "context": "Chat",
      "bindings": {
        "meta+b": "command:bu"
      }
    }
  ]
}`;
/** Short height drops the help (T-1B.9); pressing h then says how to get room for it. */
export const SHORT_HELP_TEXT =
  "Help needs a docked pane 12 rows or taller: Ctrl+X then an arrow resizes the pane.";
export const NO_NAME_TEXT =
  "Mine needs the session's name, which ai c sets in CLAUDE_CODE_TASK_LIST_ID and claude -n or /rename records; this session has neither, so the board shows all issues";

const assigneeLabel = (assignee: string): string => (assignee === "" ? "" : `@${assignee}`);

const MORE = glyphOf("text.more");

const messageOf = (reason: unknown): string =>
  reason instanceof Error ? reason.message : String(reason);

/** The cards a board page draws, in its lanes and among the statuses bd did not list. */
const cardsOf = (view: BoardView): number =>
  view.unplaced.length +
  view.lanes.reduce((sum, lane) => sum + lane.cells.reduce((n, cell) => n + cell.length, 0), 0);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const present = <T>(items: readonly (T | undefined | false)[]): T[] =>
  items.filter((item): item is T => item !== undefined && item !== false);

/**
 * The `/show-beads-ui` pane: its state, the bd reads and writes behind each action, and its drawing. It
 * holds no `$`: register.ts binds it to a Host at session start. Every domain rule is core's.
 */
export class BeadsPane {
  host: Host | undefined;
  isOpen = false;
  board: BoardState = INITIAL_BOARD_STATE;
  readyIds: ReadonlySet<string> | undefined;
  filter: FilterState = EMPTY_FILTER_STATE;
  /** The open view's id, a Tab or a view registered later (D-35). */
  tab: string = DEFAULT_TAB;
  /** Every view the pane and the band draw (D-35): their navs and drawing come from it. */
  readonly views = new ViewRegistry();
  /** The board's issues as the row indicators read them (D-41), kept while the issues are. */
  private indicatorMemo: { issues: readonly Issue[]; read: IndicatorRead } | undefined;
  /** The task panel's settings (T-2B.2, T-2B.8). */
  readonly panel = new PanelSettingsState();
  /** The Tasks view shows its collapsed tasks (T-2B.2). */
  expanded = false;
  /** The options menu is open (T-2B.4), about `menuFor` when a task was focused, on `menuOn`. */
  menuOpen = false;
  menuOn: SurfaceId = "pane";
  /** The band's overview draws the help in place of its view (T-2C.8). */
  bandHelp = false;
  menuFor: string | undefined;
  /** The column a right click opened the menu at (T-2B.5); undefined when a key or button did. */
  menuX: number | undefined;
  /** The task list's Client failed (T-2B.5): the element tree draws the list for the session. */
  clientFaulted = false;
  /** Whether the terminal draws an Image's pixels (T-2C.13), read at session start. */
  images: ImageVerdict = { images: false, reason: "the terminal is not read yet" };
  /** The props the task list's Client was last handed, which its posts are read against. */
  private clientProps: TaskClientProps | undefined;
  /** The Settings view's last notice. */
  settingsNotice: Notice | undefined;
  /** The body size the pane last drew at, for the actions that run between draws. */
  private frame: PaneFrame = { width: WANTED_COLUMNS, placement: "dock" };
  swimlane: SwimlaneMode = "none";
  sort: SortSpec = DEFAULT_SORT;
  config: ResolvedConfig = { config: DEFAULT_CONFIG, problems: [] };
  detailId: string | undefined;
  /** The store the Detail's issue was read from, when it is not the pane's: a band row's. */
  private detailStore: string | undefined;
  detail: DetailState | undefined;
  detailError: string | undefined;
  /** The open issue's comments (BU-mg2.3.15), read with its detail; undefined until read. */
  comments: Comment[] | undefined;
  commentsError: string | undefined;
  /** What the comment control holds: kept when its write fails, so no typed text is lost. */
  commentDraft = "";
  commentSaving = false;
  commentError: string | undefined;
  /** The host's held items (D-37), read with each Detail. */
  readonly review: ReviewFeed;
  /** The held item open in the reader, over the Detail (T-2C.5). */
  readonly reader: ReviewReader;
  /** The Review section's page of held items. */
  reviewPage = 0;
  /** The view the reader was opened from, which draws it: the Detail or the Review view. */
  readerOn: "detail" | "review" = "detail";
  /**
   * The Review view (T-2C.6): the firstmate lists its pair (`pair`) or its own (`mine`), any
   * other session its own; its filter, sort, group and page.
   */
  reviewScope: ReviewScope = "mine";
  reviewFilter: ReviewFilterState = initialReviewFilter();
  reviewSort: ReviewSort = "updated";
  reviewGroup: ReviewGroup = "none";
  reviewPages: Record<SurfaceId, number> = { pane: 0, band: 0 };
  undo: UndoClose | undefined;
  notice: Notice | undefined;
  focusedId: string | undefined;
  help = false;
  quickAddText = "";
  /** The session-start open (T-2B.7) has run: a session never opens the panel unasked twice. */
  private started = false;
  /** The person has opened the pane this session. */
  private asked = false;
  /** The close or delete confirmation, wired by register.ts. */
  onConfirmIssue: ((issue: Issue, issues: readonly Issue[], close?: boolean) => void) | undefined;
  /**
   * A write succeeded in the store at the directory given: the band redraws its counts once more
   * (T-1B.5) and the store publishes (T-2B.6); wired by register.ts.
   */
  onWrite: ((store: string) => void) | undefined;
  /**
   * A task row pressed in the band's overview (D-36): the band opens its detail there; wired by
   * register.ts. Unset, a band press opens it in the pane, as the pane's own rows do.
   */
  onBandOpen: ((id: string) => void) | undefined;
  /** A view a press on the band asked for (a menu's Go to): the band's overview opens it. */
  onBandView: ((view: string) => void) | undefined;
  /** The inventory's stores out of step with the pair (D-34), named in the header. */
  unsynced: string[] = [];
  /** Display ids minted after a create whose write has not succeeded, retried on each refresh. */
  pendingIds: PendingDisplayId[] = [];
  /** The last failed write of each pending display id, by issue id. */
  private pendingErrors: Record<string, string> = {};
  /** The page each board cell shows, by core's cellKey. */
  cellPages: Record<string, number> = {};
  lanePage = 0;
  unplacedPage = 0;
  backlogPage = 0;
  /** The body width the pane last drew at, for the page steps that run between draws. */
  private width = WANTED_COLUMNS;
  /** Mine or All (D-29): a firstmate, or a session with no name, starts on All. */
  scope: Scope = "all";
  /** The Dolt head of the board snapshot drawn; undefined when bd was read directly. */
  private boardHead: string | undefined;
  /** When the pane last wrote: a snapshot read before it is not drawn, bd is read instead. */
  private wroteAt = 0;
  /** Why the store's board snapshot cannot be drawn, as the refresher named it. */
  boardSkipped: string | undefined;
  /**
   * True after a periodic snapshot check found a live refresher that has not served the store:
   * no current snapshot of it, or a read of it that failed. The pane then spaces its own reads.
   */
  private unserved = false;
  /** The spacing of the pane's own reads while `unserved`; undefined at refresh_seconds. */
  private backoffMs: number | undefined;
  /** The earliest time the next of those reads runs. */
  private nextDirectAt = 0;
  /**
   * The Timeline's own read (T-2B.9): the store's closed epics and milestones, read when the
   * Timeline opens, and kept while the board draws the same snapshot head of the same store.
   */
  private timelineRead: { store: string; head: string | undefined; issues: Issue[] } | undefined;
  private timelineReading = false;

  /** The store the pane reads (D-24), from the last refresh; undefined before the first. */
  store: StoreResolution | undefined;
  /** True while the pane has stepped aside for the delete confirmation. */
  private suspended = false;
  private refreshing = false;
  private queued = false;
  private queuedDirect = false;
  private timer: Timer | undefined;
  private timerMs = 0;

  /**
   * @param stores the session's store resolution, shared with the band (D-24)
   * @param bandSettings the band's settings, drawn in the pane's band settings section (T-1B.11)
   */
  constructor(
    private readonly stores: StoreResolver,
    private readonly bandSettings?: BandSettingsPanel,
  ) {
    this.views.drawWith(
      "tasks",
      (surface) => this.drawTasks(surface),
      (surface) => this.drawInputs(surface, false),
    );
    this.views.drawWith(
      "board",
      (surface) => this.drawBoard(surface),
      (surface) => this.drawInputs(surface, true),
    );
    this.views.drawWith(
      "backlog",
      (surface) => this.drawBacklog(surface),
      (surface) => this.drawInputs(surface, true),
    );
    this.views.drawWith("detail", (surface) => this.drawDetail(surface));
    this.views.drawWith("timeline", (surface) => this.drawTimeline(surface));
    this.views.drawWith("settings", (surface) => this.drawSettingsView(surface));
    this.views.drawWith("review", (surface) => this.drawReviewView(surface));
    this.review = new ReviewFeed(stores);
    this.reader = new ReviewReader(stores, this.review);
    this.reader.onChange = () => this.host?.invalidate();
  }

  async bind(host: Host): Promise<void> {
    this.host = host;
    this.review.bind(host);
    this.reader.bind(host);
    await this.panel.bind(host);
    await this.loadPrefs();
    void this.refresh();
  }

  /** A write the pane made landed: a snapshot read before now is not drawn. */
  private async markWrite(): Promise<void> {
    const now = await this.host?.now().catch(() => undefined);
    if (now !== undefined) this.wroteAt = now;
  }

  /** As markWrite, and the band and the publish hear of the store written, `store` (T-1B.5). */
  private async wrote(store: string): Promise<void> {
    await this.markWrite();
    this.onWrite?.(store);
  }

  private async loadPrefs(): Promise<void> {
    const pending = await this.host?.storeGet(PENDING_IDS_KEY).catch(() => undefined);
    for (const entry of readPendingDisplayIds(pending)) {
      if (!this.pendingIds.some((known) => known.id === entry.id)) this.pendingIds.push(entry);
    }
    const session = this.stores.sessionName;
    this.scope = session !== undefined && !isFirstmate(session) ? "mine" : "all";
    this.reviewScope = this.firstmate ? "pair" : "mine";
    const scopes = await this.host?.storeGet(SCOPE_KEY).catch(() => undefined);
    const chosen = isRecord(scopes) ? scopes[session ?? ""] : undefined;
    if (chosen === "mine" || chosen === "all") this.scope = chosen;
    const stored = await this.host?.storeGet(PREFS_KEY).catch(() => undefined);
    if (!isRecord(stored)) return;
    if (typeof stored.view === "string" && this.opens(stored.view)) this.tab = stored.view;
    if (typeof stored.filter === "string") {
      this.filter = submitFilter(EMPTY_FILTER_STATE, stored.filter);
    }
    if (typeof stored.swimlane === "string") {
      const mode = parseSwimlaneMode(stored.swimlane);
      if (mode.ok) this.swimlane = mode.value;
    }
    if (typeof stored.sort === "string") {
      const sort = parseSort(stored.sort);
      if (sort.ok) this.sort = sort.value;
    }
  }

  private savePrefs(): void {
    const prefs: Prefs = {
      view: this.tab,
      filter: this.filter.text,
      swimlane: this.swimlane,
      sort: sortLabel(this.sort),
    };
    void this.host?.storeSet(PREFS_KEY, prefs).catch(() => undefined);
  }

  private savePending(): void {
    const pending = this.pendingIds.map(({ id, displayId }) => ({ id, displayId }));
    void this.host?.storeSet(PENDING_IDS_KEY, pending).catch(() => undefined);
  }

  /**
   * Retries each pending display id against the store as just read: the same id again, never a
   * second one; an issue that now carries an id, or is gone, drops it (D-9). bd has no
   * compare-and-set on metadata, so the write runs only when a `bd show` of that one issue, read
   * just before it, still finds no id; an unreadable show writes nothing and keeps it pending.
   */
  private async retryPendingIds(): Promise<void> {
    const done = new Set<string>();
    let wrote: string | undefined;
    for (const pending of [...this.pendingIds]) {
      let step = pendingDisplayIdStep(pending, this.board.issues);
      if (step.kind === "write") {
        const shown = await this.run(showArgv(pending.id), READ_TIMEOUT_MS);
        const parsed = shown.ok ? parseBdShow(shown.stdout) : undefined;
        const issue =
          parsed?.ok === true ? parsed.value.find((one) => one.id === pending.id) : undefined;
        if (issue === undefined) {
          this.pendingErrors[pending.id] = shown.ok
            ? `re-reading it failed: bd show ${pending.id} returned nothing beads-ui can read`
            : this.failure("re-reading it", shown);
          continue;
        }
        step = pendingDisplayIdStep(pending, [issue]);
      }
      if (step.kind === "kept") {
        this.note(
          `${pending.id} already carries ${step.existing}; ${pending.displayId} was not written`,
          "warning",
        );
      } else if (step.kind === "write") {
        const ran = await this.run(step.argv, WRITE_TIMEOUT_MS);
        if (!ran.ok) {
          this.pendingErrors[pending.id] = this.failure("writing its display id", ran);
          continue;
        }
        wrote = ran.dir;
        this.note(`wrote ${pending.displayId} for ${pending.id}`, "success");
      }
      delete this.pendingErrors[pending.id];
      done.add(pending.id);
    }
    if (done.size > 0) {
      this.pendingIds = this.pendingIds.filter((pending) => !done.has(pending.id));
      this.savePending();
    }
    if (wrote !== undefined) {
      this.queued = true;
      this.onWrite?.(wrote);
    }
  }

  /**
   * One bd call. `streamed` reads it through `$.process.spawn`, for a read whose output can pass
   * the 4 MiB `$.process.run` keeps; a `$.process.run` read cut at that limit is a failure.
   */
  private async run(
    argv: readonly string[],
    timeoutMs: number,
    { streamed = false }: { streamed?: boolean } = {},
  ): Promise<Ran> {
    const dir = this.storePath();
    return { ...(await this.runAt(dir, argv, timeoutMs, streamed)), dir };
  }

  private async runAt(
    dir: string,
    argv: readonly string[],
    timeoutMs: number,
    streamed: boolean,
  ): Promise<RunResult> {
    const host = this.host;
    if (host === undefined) {
      return { ok: false, exitCode: null, stdout: "", stderr: "", message: "no session" };
    }
    try {
      const result = streamed
        ? await host.stream(dir, argv, timeoutMs)
        : await host.runIn(dir, argv, timeoutMs);
      if ("isStdoutTruncated" in result && result.isStdoutTruncated === true) {
        return {
          ok: false,
          exitCode: result.exitCode,
          stdout: result.stdout,
          stderr: result.stderr,
          message: `its output passed the ${RUN_OUTPUT_LIMIT} $.process.run keeps and was cut short`,
        };
      }
      if (result.exitCode === 0) {
        return { ok: true, exitCode: 0, stdout: result.stdout, stderr: result.stderr };
      }
      return {
        ok: false,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        message: result.stderr.trim() || result.stdout.trim(),
      };
    } catch (reason) {
      return { ok: false, exitCode: null, stdout: "", stderr: "", message: messageOf(reason) };
    }
  }

  private failure(what: string, ran: Ran): string {
    if (ran.ok) return "";
    const detail = ran.message === "" ? "" : `: ${ran.message}`;
    if (ran.exitCode === 0) return `${what} failed${detail}`;
    const how = ran.exitCode === null ? "timed out or could not start" : `exit ${ran.exitCode}`;
    return `${what} failed (${how})${detail}`;
  }

  /** The directory bd runs in: the resolved store's, else the session's own. */
  storePath(): string {
    return this.store?.ok === true ? this.store.path : (this.host?.cwd ?? "");
  }

  /** Resolves the session's store (D-24) and reads its settings, both at call time. */
  private async readConfig(): Promise<ResolvedConfig> {
    if (this.host === undefined) return this.config;
    const { resolution, config, problems, inventory } = await this.stores.resolve();
    this.store = resolution;
    this.unsynced = inventory.ok
      ? inventory.value.filter((store) => !store.synced).map((store) => store.name)
      : [];
    await this.panel.read(config.text);
    const resolved = resolveConfig(config.text, this.storePath());
    const theme = resolveTheme(config.text);
    const glyphs = resolveGlyphs(config.text);
    const restyled = setTheme(theme.overrides);
    const switched = setIndicatorSwitches(this.panel.indicators);
    if (setAscii(glyphs.ascii) || restyled || switched) this.host.invalidate();
    return {
      ...resolved,
      problems: [
        ...resolved.problems,
        ...problems,
        ...this.panel.problems,
        ...theme.problems,
        ...glyphs.problems,
      ],
    };
  }

  private retime(): void {
    const host = this.host;
    const ms = this.config.config.refreshSeconds * 1000;
    if (host === undefined || ms === this.timerMs) return;
    this.timer?.cancel();
    this.timerMs = ms;
    this.timer = host.every(ms, () => {
      void this.refresh();
    });
  }

  private dispatch(event: BoardEvent): void {
    this.board = reduceBoard(this.board, event);
  }

  private async stamp(): Promise<string> {
    const ms = (await this.host?.now().catch(() => undefined)) ?? 0;
    return clockStamp(ms, new Date(ms).getTimezoneOffset());
  }

  /**
   * One read set. The board comes from the host refresher's snapshot of the store while one is
   * running and current (D-26, D-29), else from bd: `bd statuses`, the open issues and the newest
   * closed page, never every closed issue (T-1B.8). `direct` always reads bd, as after a write
   * and when the pane opens. While a refresher runs but has not served the store, as when a slow
   * server times its reads out, a periodic refresh reads bd at refresh_seconds, then twice that
   * apart, doubling up to `backoff_max_seconds`, so the panes do not add load to that server; a
   * current snapshot resets the spacing. While the pane is open it also reads `bd ready` and the
   * open Detail's `bd show` and `bd history --events`. A failed or timed-out read keeps the last
   * good board, and the next refresh tries again.
   */
  async refresh(options: { direct?: boolean } = {}): Promise<void> {
    if (this.host === undefined) return;
    if (this.refreshing) {
      this.queued = true;
      if (options.direct === true) this.queuedDirect = true;
      return;
    }
    this.refreshing = true;
    try {
      this.config = await this.readConfig();
      this.retime();
      if (this.store?.ok !== true) return;
      const full = this.isOpen;
      const snapshot = options.direct === true ? false : await this.fromSnapshot(true);
      let loaded = snapshot;
      const ready = full ? this.run(readyArgv(), READ_TIMEOUT_MS) : undefined;
      if (options.direct !== true && !this.unserved) {
        this.backoffMs = undefined;
        this.nextDirectAt = 0;
      }
      if (!snapshot && (options.direct === true || (await this.directDue()))) {
        const [open, closed] = boardReadArgvs();
        const [statuses, opened, closedPage] = await Promise.all([
          this.run(statusesArgv(), READ_TIMEOUT_MS),
          this.run(open, READ_TIMEOUT_MS, { streamed: true }),
          this.run(closed, READ_TIMEOUT_MS),
        ]);
        loaded = this.applyReads(statuses, [opened, closedPage], await this.stamp());
        if (loaded) this.boardHead = undefined;
      }
      if (loaded) await this.retryPendingIds();
      if (full && this.tab === "timeline" && this.timelineRead?.store !== this.store.path) {
        void this.readTimeline();
      }
      const readied = await ready;
      if (readied?.ok === true) {
        const parsed = parseBdReady(readied.stdout);
        if (parsed.ok) this.readyIds = new Set(parsed.value.map((issue) => issue.id));
      }
      for (const id of this.board.refresh) {
        const shown = await this.run(showArgv(id), READ_TIMEOUT_MS);
        const parsed = shown.ok ? parseBdShow(shown.stdout) : undefined;
        const issue = parsed?.ok === true ? parsed.value.find((one) => one.id === id) : undefined;
        if (issue !== undefined) this.dispatch({ type: "issue-refreshed", issue });
      }
      if (full && this.detailId !== undefined) await this.loadDetail(this.detailId);
      else await this.loadReview();
      if (this.undo !== undefined) {
        const undone = this.board.issues.find((issue) => issue.id === this.undo?.id);
        if (undone !== undefined && undone.status !== this.undo.closed) this.undo = undefined;
      }
    } finally {
      this.refreshing = false;
      this.host?.invalidate();
      if (this.queued) {
        const direct = this.queuedDirect;
        this.queued = false;
        this.queuedDirect = false;
        void this.refresh({ direct });
      }
    }
  }

  /**
   * Whether a periodic refresh the snapshot did not serve reads bd now. Only while the last check
   * found a live refresher that has not served the store does it wait: the spacing doubles from
   * refresh_seconds at each read up to backoff_max_seconds, both read at call time.
   */
  private async directDue(): Promise<boolean> {
    if (!this.unserved) return true;
    const now = (await this.host?.now().catch(() => undefined)) ?? 0;
    if (now < this.nextDirectAt) return false;
    const { refreshSeconds, backoffMaxSeconds } = this.config.config;
    this.backoffMs =
      this.backoffMs === undefined
        ? refreshSeconds * 1000
        : Math.min(this.backoffMs * 2, backoffMaxSeconds * 1000);
    this.nextDirectAt = now + this.backoffMs;
    return true;
  }

  /** The host refresher's state directory, where the board snapshots live. */
  private async stateDir(): Promise<string | undefined> {
    const xdgStateHome = await this.host?.stateHome().catch(() => undefined);
    return stateDirOf({ xdgStateHome, home: this.stores.home });
  }

  /**
   * Draws the board from the refresher's snapshot of the store (D-29); true when the board now
   * shows it, or already shows that snapshot. With `current`, only while a refresher runs and has
   * confirmed the snapshot within STALE_MS, and never over a read of bd made after it: so a
   * periodic refresh costs no bd call. Without it, any snapshot of the store will do, as when the
   * pane opens and the board has nothing yet to draw (T-1B.8). A store the refresher skipped is
   * named on the pane and read directly.
   */
  private async fromSnapshot(current: boolean): Promise<boolean> {
    if (current) this.unserved = false;
    const host = this.host;
    const dir = await this.stateDir();
    if (host === undefined || dir === undefined || this.store?.ok !== true) return false;
    const path = this.store.path.replace(/\/+$/, "");
    const [leaseText, now] = await Promise.all([
      host.readFile(`${dir}/${LEASE_FILE}`).catch(() => undefined),
      host.now().catch(() => 0),
    ]);
    const lease = leaseText === undefined ? undefined : parseFileLease(leaseText);
    const token = lease === undefined ? undefined : lease.token;
    if (token !== undefined && !isRefresherToken(token)) return false;
    const countsFile = token === undefined ? SNAPSHOT_FILE : snapshotFileName(token);
    const countsText = await host.readFile(`${dir}/${countsFile}`).catch(() => undefined);
    const parsed = countsText === undefined ? undefined : parseSnapshot(countsText);
    const counts =
      parsed?.ok === true &&
      isRefresherToken(parsed.value.token) &&
      (token === undefined || parsed.value.token === token)
        ? parsed.value
        : undefined;
    const entry: BoardEntry | undefined = counts?.boards?.find(
      (one) => one.path.replace(/\/+$/, "") === path,
    );
    this.boardSkipped = entry?.ok === false ? entry.error : undefined;
    const live = refresherRunning(lease, now);
    const unserved = () => {
      if (current) this.unserved = live;
      return false;
    };
    if (counts === undefined) return unserved();
    if (current) {
      if (entry?.ok === false && entry.paneReads === true) return false;
      if (entry?.ok !== true || !live) return unserved();
      if (now - entry.checkedAt > STALE_MS) return unserved();
      if (entry.readAt < this.wroteAt) return false;
      if (entry.head === this.boardHead && this.board.loaded) return true;
    }
    if (entry?.ok === false) return false;
    const file = entry?.ok === true ? entry.file : boardFileName(path);
    const text = await host
      .readFile(`${dir}/${boardPath(counts.token, file)}`)
      .catch(() => undefined);
    const board = text === undefined ? undefined : parseBoardSnapshot(text);
    if (board?.ok !== true || board.value.path.replace(/\/+$/, "") !== path) return unserved();
    const issues = parseIssueRows(board.value.issues);
    const statuses = parseStatusesJson(board.value.statuses);
    if (!issues.ok || !statuses.ok || statuses.value.length === 0) return unserved();
    const confirmed =
      entry?.ok === true && entry.head === board.value.head ? entry.checkedAt : board.value.readAt;
    this.dispatch({
      type: "load-succeeded",
      issues: issues.value,
      statuses: statuses.value,
      at: this.stampOf(confirmed),
    });
    this.boardHead = board.value.head;
    return true;
  }

  private stampOf(ms: number): string {
    return clockStamp(ms, new Date(ms).getTimezoneOffset());
  }

  /**
   * Applies one read set, `bd statuses` and the board's lists (the open issues and the closed
   * page); true when the store's issues loaded.
   */
  private applyReads(statuses: Ran, lists: readonly Ran[], at: string): boolean {
    const issues: Issue[] = [];
    const seen = new Set<string>();
    for (const list of lists) {
      if (!list.ok) {
        this.dispatch({ type: "load-failed", exitCode: list.exitCode, message: list.message });
        return false;
      }
      const parsed = parseBdList(list.stdout);
      if (!parsed.ok) {
        this.dispatch({
          type: "load-failed",
          exitCode: list.exitCode,
          message: `${parsed.error.message} at ${parsed.error.path}`,
        });
        return false;
      }
      for (const issue of parsed.value) {
        if (seen.has(issue.id)) continue;
        seen.add(issue.id);
        issues.push(issue);
      }
    }
    const parsedStatuses = statuses.ok ? parseBdStatuses(statuses.stdout) : undefined;
    const known = parsedStatuses?.ok === true ? parsedStatuses.value : this.board.statuses;
    if (known.length === 0) {
      this.dispatch({
        type: "load-failed",
        command: "bd statuses",
        exitCode: statuses.ok ? 0 : statuses.exitCode,
        message: !statuses.ok
          ? statuses.message
          : parsedStatuses?.ok === false
            ? `${parsedStatuses.error.message} at ${parsedStatuses.error.path}`
            : "it listed no statuses",
      });
      return false;
    }
    this.dispatch({ type: "load-succeeded", issues, statuses: known, at });
    return true;
  }

  /**
   * The Timeline opened (T-2B.9): reads the store's closed epics and milestones, one bd call a
   * type, unless the last read was of this store at the snapshot head the board draws. A failed
   * read keeps the last good one and says so; the Timeline still draws the board's own.
   */
  private async readTimeline(): Promise<void> {
    if (this.store?.ok !== true || this.timelineReading) return;
    const store = this.store.path;
    const head = this.boardHead;
    const kept = this.timelineRead;
    if (kept?.store === store && head !== undefined && kept.head === head) return;
    this.timelineReading = true;
    try {
      await this.readTimelineOf(store, head);
    } finally {
      this.timelineReading = false;
    }
  }

  private async readTimelineOf(store: string, head: string | undefined): Promise<void> {
    const argvs = timelineReadArgvs(TIMELINE_TYPES);
    const ran = await Promise.all(
      argvs.map((argv) => this.run(argv, READ_TIMEOUT_MS, { streamed: true })),
    );
    const issues: Issue[] = [];
    for (const [i, read] of ran.entries()) {
      const what = `bd list --type ${TIMELINE_TYPES[i]}`;
      const parsed = read.ok ? parseBdList(read.stdout) : undefined;
      if (parsed?.ok !== true) {
        const failure = !read.ok
          ? this.failure(what, read)
          : `${what} failed: ${parsed?.ok === false ? `${parsed.error.message} at ${parsed.error.path}` : "unreadable"}`;
        this.note(
          `The Timeline shows only the newest closed epics and milestones: ${failure}`,
          "warning",
        );
        const kept = this.timelineRead?.store === store ? this.timelineRead.issues : [];
        this.timelineRead = { store, head: undefined, issues: kept };
        this.host?.invalidate();
        return;
      }
      issues.push(...parsed.value);
    }
    this.timelineRead = { store, head, issues };
    this.host?.invalidate();
  }

  /** What the Timeline places: the board's issues, then the closed ones only its own read has. */
  private timelineIssues(): Issue[] {
    const read = this.timelineRead;
    if (read === undefined || this.store?.ok !== true || read.store !== this.store.path) {
      return [...this.board.issues];
    }
    const known = new Set(this.board.issues.map((issue) => issue.id));
    return [...this.board.issues, ...read.issues.filter((issue) => !known.has(issue.id))];
  }

  /** `/show-beads-ui` and `/bu`: close the open pane, else open it, as the person asked. */
  async toggle(): Promise<void> {
    if (this.isOpen) {
      await this.close();
      return;
    }
    await this.open(true);
  }

  /**
   * The band's pane button (D-27, T-1B.6, T-2C.14): opens the pane focused when it is closed, and moves
   * the focus ring into it, onto its open tab, when it is open.
   */
  async openOrFocus(): Promise<void> {
    if (!this.isOpen) {
      await this.open(true);
      return;
    }
    this.settleTab();
    await this.host?.focus(PANE_ID, `tab:${this.tab}`).catch(() => undefined);
  }

  /** The panel mode draws the Tasks view: every mode but native (T-2B.7). */
  get tasksShown(): boolean {
    return showsTasks(this.panel.settings.mode);
  }

  /**
   * The views `surface` draws (D-35): the registry's, under `[surfaces]` and Settings, with no
   * Tasks under native (T-2B.7).
   */
  viewsOn(surface: SurfaceId): ViewEntry[] {
    return this.views
      .on(surface, this.panel.surfaces)
      .filter((entry) => entry.view !== "tasks" || this.tasksShown);
  }

  /** True when the pane opens `view`: a built view it draws. */
  private opens(view: string): boolean {
    return this.viewsOn("pane").some((entry) => entry.view === view && !entry.planned);
  }

  /**
   * Under native the Tasks view is never drawn: a kept or default Tasks view opens the Board. A
   * view `[surfaces]` or Settings keeps off the pane opens the first view the pane draws.
   */
  private settleTab(): void {
    if (this.tab === "tasks" && !this.tasksShown) this.tab = "board";
    if (!this.opens(this.tab)) {
      this.tab = this.viewsOn("pane").find((entry) => !entry.planned)?.view ?? DEFAULT_TAB;
    }
  }

  /**
   * The session's start (T-2B.7, D-32), once a session; a plugin reload starts it again. The pane
   * opens only when asked (`/bu`, the band's button) unless `panel.open_at_start` is on
   * (BU-ylx.10, off by default). With it on and `panel.mode` both or beads, read from
   * beads-ui.toml and the held Settings change now, the pane opens unasked on the Tasks view,
   * docked where Claude Code places it and leaving the keyboard on the prompt. Under native
   * nothing opens, and when `retired` (Claude Code's task panel is retired on this machine, D-21)
   * one toast says no task panel is enabled.
   */
  async start(retired: boolean): Promise<void> {
    if (this.started || this.host === undefined) return;
    this.started = true;
    this.config = await this.readConfig();
    if (!this.tasksShown) {
      if (retired) this.host.toast(NO_PANEL_TEXT);
      return;
    }
    if (!this.panel.settings.openAtStart) return;
    if (this.isOpen || this.asked) return;
    const kept = this.tab;
    this.tab = "tasks";
    await this.open(false).catch(() => undefined);
    if (!this.isOpen) this.tab = kept;
  }

  /**
   * Opens the pane. One the person asked for follows Claude Code's placement; one the mod opens
   * on its own (`asked` false) is withdrawn with a toast when the engine holds it unplaced.
   */
  async open(asked: boolean): Promise<void> {
    const host = this.host;
    if (host === undefined) throw new Error("beads-ui has no session yet");
    if (asked) this.asked = true;
    this.settleTab();
    if (!this.board.loaded && this.store?.ok === true) {
      await this.fromSnapshot(false).catch(() => false);
    }
    const opened = await host.openPane({
      id: PANE_ID,
      title: PANE_TITLE,
      closeOnEscape: true,
      columns: WANTED_COLUMNS,
      rows: WANTED_ROWS,
      ...(asked ? { focus: true as const } : {}),
    });
    if (!asked && isRecord(opened) && opened.isPlaced === false) {
      await host.closePane(PANE_ID).catch(() => undefined);
      host.toast(NARROW_TEXT);
      return;
    }
    this.isOpen = true;
    this.savePrefs();
    host.invalidate();
    void this.refresh({ direct: true });
    if (this.tab === "timeline") void this.readTimeline();
  }

  async close(): Promise<void> {
    await this.host?.closePane(PANE_ID);
    this.closed();
  }

  /** The pane closed, by `/show-beads-ui` or by the person (Esc, the close mark). */
  closed(): void {
    this.isOpen = false;
    this.savePrefs();
    this.host?.invalidate();
  }

  private note(text: string, token: Token = "text.default"): void {
    this.notice = { text, token };
  }

  private hint(text: string): void {
    this.notice = { text, token: "warning", hint: true };
  }

  /** An action succeeded or the tab changed: a hint it answered no longer applies. */
  private clearHint(): void {
    if (this.notice?.hint === true) this.notice = undefined;
  }

  /** A card's Move to: the guarded write, shown at once and rolled back on exit 13 (T-1.1). */
  async move(id: string, to: string): Promise<void> {
    const plan = planMove(this.board, id, to);
    if (!plan.ok) {
      if (plan.error.kind !== "same-status") this.note(plan.error.message, "error");
      this.host?.invalidate();
      return;
    }
    const issue = this.board.issues.find((candidate) => candidate.id === id);
    if (to === CLOSED_STATUS && issue !== undefined) {
      this.onConfirmIssue?.(issue, [], true);
      return;
    }
    const from = issue?.status ?? "";
    this.notice = undefined;
    this.undo = undefined;
    this.dispatch(plan.value.event);
    this.host?.invalidate();
    const ran = await this.run(plan.value.argv, WRITE_TIMEOUT_MS);
    if (ran.ok) {
      await this.wrote(ran.dir);
      this.dispatch({ type: "move-succeeded", id });
      this.undo = undoForMove(this.board.statuses, {
        id,
        label: issue?.displayId ?? id,
        from,
        to,
      });
    } else {
      this.dispatch({
        type: "move-failed",
        id,
        exitCode: ran.exitCode ?? -1,
        message: ran.message,
      });
    }
    await this.refresh({ direct: true });
  }

  /** Quick-add (T-1.4): `bd create`, then the display id when the store uses them. */
  async quickAdd(line: string): Promise<void> {
    const parsed = parseQuickAdd(line);
    if (!parsed.ok) {
      this.quickAddText = line;
      this.note(parsed.error.message, "error");
      this.host?.invalidate();
      return;
    }
    this.undo = undefined;
    this.config = await this.readConfig();
    if (this.store?.ok !== true) {
      this.quickAddText = line;
      this.host?.invalidate();
      return;
    }
    const created = await this.run(createArgv(parsed.value), WRITE_TIMEOUT_MS);
    if (!created.ok) {
      this.quickAddText = line;
      this.note(this.failure("bd create", created), "error");
      await this.refresh({ direct: true });
      return;
    }
    this.quickAddText = "";
    await this.wrote(created.dir);
    const id = parseBdCreatedId(created.stdout);
    if (!id.ok) {
      this.note(
        `bd create succeeded but its output was unreadable: ${id.error.message}`,
        "warning",
      );
      await this.refresh({ direct: true });
      return;
    }
    const budgetEnv = await this.host
      ?.slugBudgetEnv()
      .catch(() => ({ body: undefined, child: undefined }));
    const plan = planDisplayId({
      policy: this.config.config.idPolicy,
      issues: this.board.issues,
      createdId: id.value,
      title: parsed.value.title,
      child: false,
      random: Math.random,
      budgets: slugBudgets(budgetEnv ?? {}),
    });
    if (!plan.ok) {
      this.note(`created ${id.value}; no display id: ${plan.error.message}`, "warning");
    } else if (plan.value.kind === "attach") {
      const attached = await this.run(plan.value.argv, WRITE_TIMEOUT_MS);
      if (attached.ok) {
        this.note(`created ${id.value} as ${plan.value.displayId}`, "success");
      } else {
        const failure = this.failure("writing its display id", attached);
        this.pendingIds = [
          ...this.pendingIds.filter((pending) => pending.id !== id.value),
          { id: id.value, displayId: plan.value.displayId },
        ];
        this.pendingErrors[id.value] = failure;
        this.savePending();
        this.note(`created ${id.value}; ${failure}`, "warning");
      }
    } else {
      this.note(`created ${id.value}`, "success");
    }
    await this.refresh({ direct: true });
  }

  submitFilter(text: string): void {
    this.filter = submitFilter(this.filter, text);
    this.clearHint();
    this.resetPages();
    this.savePrefs();
    this.host?.invalidate();
  }

  /** A new filter, swimlane or sort reorders every list, so each starts again at its first page. */
  private resetPages(): void {
    this.cellPages = {};
    this.lanePage = 0;
    this.unplacedPage = 0;
    this.backlogPage = 0;
  }

  /** Steps one board cell's page (or the unplaced cards', key `unplaced`), wrapping at the ends. */
  stepCell(key: string, delta: number): void {
    const view = this.boardViewAt(this.width);
    const page =
      key === view.unplacedPage.key
        ? view.unplacedPage
        : view.lanes.flatMap((lane) => lane.pages).find((candidate) => candidate.key === key);
    if (page === undefined) return;
    this.clearHint();
    const next = stepPage(page.page, page.pages, delta);
    if (key === view.unplacedPage.key) this.unplacedPage = next;
    else this.cellPages = { ...this.cellPages, [key]: next };
    this.host?.invalidate();
  }

  /** Steps the lane page, wrapping at the ends. */
  stepLanes(delta: number): void {
    const { lanePage } = this.boardViewAt(this.width);
    this.lanePage = stepPage(lanePage.page, lanePage.pages, delta);
    this.clearHint();
    this.host?.invalidate();
  }

  /**
   * `p` and `b`: on the Board the next or previous page of the focused card's cell, on the
   * Backlog of the list. The focused card or row leaves the drawing, so the focus ring moves onto
   * the new page's first one instead of falling back to the prompt.
   */
  async stepFocusedPage(delta: number): Promise<void> {
    if (this.tab === "review") {
      this.stepReviewPage(delta);
      return;
    }
    if (this.tab === "backlog") {
      await this.stepBacklog(delta, true);
      return;
    }
    const view = this.boardViewAt(this.width);
    const id = this.focusedId;
    const cells = [
      ...view.lanes.flatMap((lane) =>
        lane.cells.map((cards, i) => ({ cards, page: lane.pages[i] })),
      ),
      { cards: view.unplaced, page: view.unplacedPage },
    ];
    const cell = cells.find(({ cards }) => cards.some((card) => card.id === id));
    if (cell?.page === undefined) {
      this.hint(FOCUS_HINT);
      this.host?.invalidate();
      return;
    }
    this.stepCell(cell.page.key, delta);
    const after = this.boardViewAt(this.width);
    const drawn =
      cell.page.key === after.unplacedPage.key
        ? after.unplaced
        : after.lanes.flatMap(
            (lane) => lane.cells[lane.pages.findIndex((p) => p.key === cell.page?.key)] ?? [],
          );
    const first = drawn[0];
    if (first === undefined) return;
    this.focusedId = first.id;
    await this.host?.focus(PANE_ID, `open:${first.id}`).catch(() => undefined);
  }

  /**
   * Switches tab. The focus ring moves onto the tab's own button, which every tab draws: left on
   * an element the new tab does not draw (a card's detail button), the ring and the keyboard
   * would fall back to the prompt.
   */
  setTab(tab: string): void {
    if (!this.opens(tab)) return;
    this.tab = tab;
    this.menuOpen = false;
    this.clearHint();
    this.savePrefs();
    this.host?.invalidate();
    void this.host?.focus(PANE_ID, `tab:${tab}`).catch(() => undefined);
    if (tab === "timeline") void this.readTimeline();
    if (tab === "review") void this.loadReview().then(() => this.host?.invalidate());
  }

  cycleSwimlane(): void {
    if (this.tab === "review") {
      this.cycleReviewGroup();
      return;
    }
    this.swimlane = nextSwimlaneMode(this.swimlane);
    this.clearHint();
    this.resetPages();
    this.savePrefs();
    this.host?.invalidate();
  }

  /** The board as drawn: on Mine, only the issues assigned to this session (D-29). */
  shown(): BoardState {
    const session = this.stores.sessionName;
    if (this.scope === "all" || session === undefined) return this.board;
    return { ...this.board, issues: this.scoped(this.board.issues) };
  }

  /** `issues` as the scope draws them: on Mine, only the ones assigned to this session. */
  private scoped(issues: readonly Issue[]): Issue[] {
    const session = this.stores.sessionName;
    if (this.scope === "all" || session === undefined) return [...issues];
    return issues.filter((one) => one.assignee === session);
  }

  /**
   * `a`: Mine and All. The choice is kept in `$.store` under this session's name, read back and
   * merged so another session's choice is kept.
   */
  async toggleScope(): Promise<void> {
    if (this.tab === "review") {
      this.toggleReviewScope();
      return;
    }
    if (this.stores.sessionName === undefined) {
      this.hint(NO_NAME_TEXT);
      this.host?.invalidate();
      return;
    }
    this.scope = this.scope === "mine" ? "all" : "mine";
    this.clearHint();
    this.resetPages();
    this.host?.invalidate();
    const host = this.host;
    if (host === undefined) return;
    const held = await host.storeGet(SCOPE_KEY).catch(() => undefined);
    const scopes = isRecord(held) ? held : {};
    await host
      .storeSet(SCOPE_KEY, { ...scopes, [this.stores.sessionName ?? ""]: this.scope })
      .catch(() => undefined);
  }

  cycleSort(): void {
    if (this.tab === "review") {
      this.cycleReviewSort();
      return;
    }
    this.sort = nextSort(this.sort);
    this.clearHint();
    this.resetPages();
    this.savePrefs();
    this.host?.invalidate();
  }

  /** Sprint (D-28, T-2B.1): a notice that the view is planned; the view stays. */
  pressPlanned(view: PlannedView): void {
    this.note(plannedText(view), "warning");
    this.host?.invalidate();
  }

  toggleHelp(): void {
    this.help = !this.help;
    this.clearHint();
    this.host?.invalidate();
  }

  /** The pane's focus ring moved onto an element: a card's or a task's own controls name it. */
  focused(element: string | undefined): void {
    const match =
      element === undefined
        ? null
        : /^(?:move|open|row|task|taskmenu|timeline):(.+)$/.exec(element);
    if (match?.[1] === undefined || match[1] === this.focusedId) return;
    this.focusedId = match[1];
    if (this.tab === "tasks" || this.tab === "timeline") this.host?.invalidate();
  }

  private focusHint(): string {
    return this.tab === "tasks" ? TASK_FOCUS_HINT : FOCUS_HINT;
  }

  /** `r` and the "+M more" control (T-2B.2): the collapsed tasks, in place, or collapsed again. */
  toggleExpanded(): void {
    this.expanded = !this.expanded;
    this.clearHint();
    this.host?.invalidate();
  }

  /**
   * `k`, or a task row's menu button (T-2B.4): opens the options menu about the focused task, or
   * about `id`, and moves the focus ring onto its first item; a second press closes it.
   */
  async toggleMenu(
    id?: string,
    x?: number,
    on: SurfaceId = "pane",
    view: string = this.tab,
  ): Promise<void> {
    if (this.menuOpen && this.menuOn === on && (id === undefined || id === this.menuFor)) {
      this.closeMenu();
      return;
    }
    if (id !== undefined) this.focusedId = id;
    this.menuX = x;
    this.menuFor = view === "detail" ? this.detailId : this.focusedId;
    this.menuOpen = true;
    this.menuOn = on;
    this.clearHint();
    this.host?.invalidate();
    if (on === "band") return;
    const first = this.menuAt(this.frame).sections.flatMap((section) => section.items)[0];
    if (first !== undefined) {
      await this.host?.focus(PANE_ID, first.key).catch(() => undefined);
    }
  }

  closeMenu(): void {
    this.menuOpen = false;
    this.host?.invalidate();
  }

  /** A menu item: the menu closes, and its action runs on the task the menu was opened about. */
  runFromMenu(command: string): void {
    this.menuOpen = false;
    if (this.menuFor !== undefined && this.tab !== "detail") this.focusedId = this.menuFor;
    this.runCommand(command);
    this.host?.invalidate();
  }

  /**
   * A post from the task list's Client (T-2B.5), read against the props it was handed: each kind
   * runs what the element tree's focus ring, row button, menu button or key runs.
   */
  async clientMessage(data: unknown): Promise<void> {
    const props = this.clientProps;
    const message = props === undefined ? undefined : parseTaskMessage(data, props);
    if (message === undefined) return;
    if (message.kind === "run") {
      if (message.id !== undefined) this.focusedId = message.id;
      this.runCommand(message.command);
      this.host?.invalidate();
      return;
    }
    if (message.kind === "menu") {
      await this.toggleMenu(message.id, message.x);
      return;
    }
    if (message.kind === "open") {
      await this.openDetailFor(message.id);
      return;
    }
    this.focused(`task:${message.id}`);
  }

  /** `ui.fault` (T-2B.5): the task list's Client failed, so the element tree draws it from now on. */
  clientFault(element: string): void {
    if (element !== TASKS_CLIENT_KEY || this.clientFaulted) return;
    this.clientFaulted = true;
    this.host?.invalidate();
  }

  /** Every command a control or a menu item runs, by COMMANDS id (T-2B.4). */
  runCommand(command: string): void {
    const view = this.views.byCommand(command);
    if (view !== undefined && !view.planned) {
      this.setTab(view.view);
      return;
    }
    const actions: Readonly<Record<string, () => void>> = {
      "tab.sprint": () => this.pressPlanned("sprint"),
      "panel.menu": () => void this.toggleMenu(),
      "tasks.more": () => this.toggleExpanded(),
      "issue.new": () => void this.focusQuickAdd(),
      "board.swimlane": () => this.cycleSwimlane(),
      "view.sort": () => this.cycleSort(),
      "view.scope": () => void this.toggleScope(),
      "band.settings": () => this.bandSettings?.toggle(),
      help: () => this.toggleHelp(),
      "card.detail": () => void this.openDetailFor(),
      "card.move": () => void this.focusMove(),
      "card.edit": () => void this.editFocused("title"),
      "card.delete": () => this.requestDelete(),
      "page.next": () => void this.stepFocusedPage(1),
      "page.back": () => void this.stepFocusedPage(-1),
      "board.lanes": () => this.stepLanes(1),
      "close.undo": () => void this.undoClose(),
      [REVIEW_MENU_COMMAND]: () => void this.openFirstReview(),
    };
    actions[command]?.();
  }

  /** Settings' Shown tasks (T-2B.2): applied at once and kept in `$.store`. */
  async setShown(text: string): Promise<void> {
    const shown = parseShownCount(text);
    if (shown === undefined) {
      this.settingsNotice = {
        text: `${JSON.stringify(text.trim())} is not a whole number from 1 to ${MAX_SHOWN}`,
        token: "error",
      };
      this.host?.invalidate();
      return;
    }
    this.settingsNotice = undefined;
    await this.panel.change({ shown });
  }

  /**
   * A Settings list (T-2B.8): the collapse rule, panel.mode, debug mode or a view's surfaces
   * (D-35), applied at once.
   */
  async chooseSetting(key: string, value: string): Promise<void> {
    this.settingsNotice = undefined;
    if (key.startsWith(SURFACE_ROW_PREFIX) && isSurfaceSetting(value)) {
      await this.panel.changeSurface(key.slice(SURFACE_ROW_PREFIX.length), value);
    } else if (key === "settings:collapse" && isCollapseRule(value)) {
      await this.panel.change({ collapse: value });
    } else if (key === "settings:mode" && isPanelMode(value)) {
      await this.panel.change({ mode: value });
    } else if (key === "settings:open-at-start") {
      await this.panel.change({ openAtStart: value === "on" });
    } else if (key === "settings:debug") {
      await this.bandSettings?.setDebug(value === "on");
    } else if (key.startsWith(INDICATOR_ROW_PREFIX)) {
      const id = key.slice(INDICATOR_ROW_PREFIX.length);
      setIndicatorSwitches({ ...this.panel.indicators, [id]: value === "on" });
      await this.panel.changeIndicator(id, value === "on");
    }
  }

  /**
   * Settings' Save to file (T-2B.8): one write of the `[panel]`, `[surfaces]`, `[indicators]` and
   * `[band]` tables into the `beads-ui.toml` the mod read, every other line kept, then nothing is
   * held in `$.store`. `[surfaces]` is written once a view has a setting, `[indicators]` once an
   * indicator has a switch.
   */
  async saveSettings(): Promise<void> {
    const panel = this.panel.settings;
    const surfaces = this.panel.surfaces;
    const switches = this.panel.indicators;
    const ascii = this.panel.ascii;
    const band = this.bandSettings;
    if (band === undefined) return;
    const saved = await band.save((text) => {
      const written = withSurfacesTable(withPanelTable(text, panel), surfaces);
      return Object.keys(switches).length === 0
        ? written
        : withIndicatorsTable(written, ascii, switches);
    });
    this.settingsNotice = band.notice;
    band.notice = undefined;
    if (saved) await this.panel.saved();
    this.host?.invalidate();
  }

  /** `e`, and `m` on the Tasks view: the task's detail, with the focus ring on one field's control. */
  async editFocused(field: EditableField): Promise<void> {
    const id = this.target();
    if (id === undefined) {
      this.hint(this.focusHint());
      this.host?.invalidate();
      return;
    }
    await this.openDetailFor(id);
    await this.host?.focus(PANE_ID, `edit:${field}`).catch(() => undefined);
  }

  /** The issue `d`, `m` and `x` act on: the focused card, or on the Detail tab its issue. */
  private target(): string | undefined {
    return this.tab === "detail" ? this.detailId : this.focusedId;
  }

  async focusMove(): Promise<void> {
    if (this.tab === "tasks") {
      await this.editFocused("status");
      return;
    }
    const id = this.focusedId;
    if (id === undefined) {
      this.hint(FOCUS_HINT);
      this.host?.invalidate();
      return;
    }
    this.clearHint();
    if (this.tab !== "board") this.setTab("board");
    this.host?.invalidate();
    await this.host?.focus(PANE_ID, `move:${id}`).catch(() => undefined);
  }

  async focusQuickAdd(): Promise<void> {
    this.clearHint();
    if (this.tab === "detail" || this.tab === "settings" || this.tab === "timeline") {
      this.setTab("board");
    }
    this.host?.invalidate();
    await this.host?.focus(PANE_ID, "quickadd").catch(() => undefined);
  }

  async openDetailFor(id: string | undefined = this.target()): Promise<void> {
    if (id === undefined) {
      this.hint(this.focusHint());
      this.host?.invalidate();
      return;
    }
    if (id !== this.detailId) {
      this.commentDraft = "";
      this.commentError = undefined;
      this.reviewPage = 0;
    }
    this.reader.state = undefined;
    this.focusedId = id;
    this.detailId = id;
    this.detailStore = undefined;
    this.detail = undefined;
    this.detailError = undefined;
    this.comments = undefined;
    this.commentsError = undefined;
    this.setTab("detail");
    await this.loadDetail(id);
    this.host?.invalidate();
  }

  /** One bd call about the Detail's issue, in the store it was read from. */
  private async runForDetail(argv: readonly string[], timeoutMs: number): Promise<Ran> {
    const dir = this.detailStore;
    if (dir === undefined) return this.run(argv, timeoutMs);
    return { ...(await this.runAt(dir, argv, timeoutMs, false)), dir };
  }

  /**
   * A task's Detail for the band's overview (D-36, T-2C.8): the issue the band read, drawn at
   * once, then read again with its history and comments from `store`, its own store, which its
   * edits and comments are written to. The pane's open view stays as it is.
   */
  async showDetail(issue: Issue, store: string): Promise<void> {
    const id = issue.id;
    if (id !== this.detailId) {
      this.commentDraft = "";
      this.commentError = undefined;
      this.reviewPage = 0;
      this.comments = undefined;
      this.commentsError = undefined;
      this.detail = openDetail(issue, []);
    }
    const trim = (path: string) => path.replace(/\/+$/, "");
    this.detailId = id;
    this.detailStore = trim(store) === trim(this.storePath()) ? undefined : store;
    this.detailError = undefined;
    this.host?.invalidate();
    await this.loadDetail(id);
    this.host?.invalidate();
  }

  /** A task opened from `surface`: in the pane's Detail, or in the band's overview. */
  private openOn(surface: Surface, id: string): Promise<void> {
    const band = this.onBandOpen;
    if (surface.id === "band" && band !== undefined) {
      band(id);
      return Promise.resolve();
    }
    return this.openDetailFor(id);
  }

  /**
   * A command pressed on the band for `view` (T-2C.8): what the pane's toolbar or menu runs for
   * that view, without moving the pane's own view or its keyboard. A view's command opens it in
   * the overview; Open, Status and Edit open the task's Detail there, whose fields edit it; New
   * points at the band's own New field; Help and the band settings draw in the overview.
   */
  runOnBand(command: string, view: string): void {
    const target = this.views.byCommand(command);
    if (target !== undefined && !target.planned) {
      this.onBandView?.(target.view);
      return;
    }
    const task = this.menuFor ?? (view === "detail" ? this.detailId : this.focusedId);
    if (command === "card.detail" || command === "card.edit" || command === "card.move") {
      if (task === undefined || this.onBandOpen === undefined) {
        this.hint(view === "tasks" ? TASK_FOCUS_HINT : BAND_TASK_HINT);
      } else {
        this.onBandOpen(task);
      }
      return;
    }
    if (command === "issue.new") {
      this.hint(BAND_NEW_HINT);
      return;
    }
    if (command === "help") {
      this.bandHelp = !this.bandHelp;
      return;
    }
    if (command === "band.settings") {
      this.onBandView?.("settings");
      return;
    }
    if (command === "panel.menu") {
      void this.toggleMenu(undefined, undefined, "band", view);
      return;
    }
    const kept = this.tab;
    this.tab = view;
    try {
      this.runCommand(command);
    } finally {
      this.tab = kept;
    }
  }

  private async loadDetail(id: string): Promise<void> {
    const [shown, history, comments] = await Promise.all([
      this.runForDetail(showArgv(id), READ_TIMEOUT_MS),
      this.runForDetail(historyArgv(id), READ_TIMEOUT_MS),
      this.runForDetail(commentsArgv(id), READ_TIMEOUT_MS),
      this.loadReview(),
    ]);
    if (this.detailId !== id) return;
    const parsedComments = comments.ok ? parseBdComments(comments.stdout) : undefined;
    if (parsedComments?.ok === true) {
      this.comments = parsedComments.value;
      this.commentsError = undefined;
    } else {
      this.commentsError = comments.ok
        ? `bd comments ${id} returned nothing beads-ui can read`
        : this.failure(`bd comments ${id}`, comments);
    }
    const issue = shown.ok ? parseBdShow(shown.stdout) : undefined;
    const first = issue?.ok === true ? issue.value.find((one) => one.id === id) : undefined;
    if (first === undefined) {
      this.detailError = shown.ok
        ? `bd show ${id} returned nothing beads-ui can read`
        : this.failure(`bd show ${id}`, shown);
      return;
    }
    const events = history.ok ? parseBdHistoryEvents(history.stdout) : undefined;
    const list = events?.ok === true ? events.value : [];
    this.detailError = history.ok ? undefined : this.failure(`bd history ${id}`, history);
    this.detail =
      this.detail === undefined || this.detail.issue.id !== id
        ? openDetail(first, list)
        : reduceDetail(this.detail, { type: "reread", issue: first, events: list });
  }

  /** An edited Detail field (T-1.3): `bd update`, then the issue is re-read before it redraws. */
  async edit(field: EditableField, text: string): Promise<void> {
    const detail = this.detail;
    if (detail === undefined) return;
    const parsed = parseFieldEdit(field, text);
    if (parsed.ok && parsed.value.field === "status" && parsed.value.value === CLOSED_STATUS) {
      if (detail.issue.status !== CLOSED_STATUS) this.onConfirmIssue?.(detail.issue, [], true);
      return;
    }
    const argv = parsed.ok ? editArgv(detail.issue, parsed.value) : parsed;
    if (!argv.ok) {
      this.detailError = argv.error.message;
      this.host?.invalidate();
      return;
    }
    this.undo = undefined;
    this.detailError = undefined;
    this.clearHint();
    this.detail = reduceDetail(detail, { type: "edit-submitted", field });
    this.host?.invalidate();
    const ran = await this.runForDetail(argv.value, WRITE_TIMEOUT_MS);
    if (this.detail === undefined) return;
    if (!ran.ok) {
      this.detail = reduceDetail(this.detail, {
        type: "edit-failed",
        exitCode: ran.exitCode ?? -1,
        message: ran.message,
      });
      this.host?.invalidate();
      return;
    }
    this.detail = reduceDetail(this.detail, { type: "edit-succeeded" });
    await this.wrote(ran.dir);
    await this.loadDetail(detail.issue.id);
    await this.refresh({ direct: true });
  }

  /**
   * A comment typed in the Detail view (BU-mg2.3.15): `bd comments add` as the session's actor,
   * then the publish hears of the write (D-33) and the comments are read again. A failed write
   * keeps the typed text in the control and says why.
   */
  async addComment(text: string): Promise<void> {
    const issue = this.detail?.issue;
    if (issue === undefined || this.commentSaving) return;
    this.commentDraft = text;
    const parsed = parseCommentDraft(text);
    if (!parsed.ok) {
      this.commentError = parsed.error;
      this.host?.invalidate();
      return;
    }
    this.commentError = undefined;
    this.commentSaving = true;
    this.host?.invalidate();
    const ran = await this.runForDetail(
      commentAddArgv(issue.id, parsed.value, this.stores.sessionName),
      WRITE_TIMEOUT_MS,
    );
    this.commentSaving = false;
    if (!ran.ok) {
      this.commentError = this.failure("adding the comment", ran);
      this.host?.invalidate();
      return;
    }
    await this.wrote(ran.dir);
    if (this.detailId === issue.id) {
      this.commentDraft = "";
      await this.loadDetail(issue.id);
    }
    this.host?.invalidate();
  }

  requestDelete(): void {
    const id = this.target();
    const issue =
      this.board.issues.find((candidate) => candidate.id === id) ??
      (this.detail?.issue.id === id ? this.detail?.issue : undefined);
    if (issue === undefined) {
      this.hint(this.focusHint());
      this.host?.invalidate();
      return;
    }
    this.undo = undefined;
    this.clearHint();
    this.onConfirmIssue?.(issue, this.board.issues);
  }

  /**
   * Steps aside for the delete confirmation. Claude Code gives an opening pane the keyboard only
   * while the prompt holds it, so the confirmation opens focused only once this pane has closed.
   */
  async suspend(): Promise<void> {
    if (!this.isOpen) return;
    this.suspended = true;
    this.isOpen = false;
    await this.host?.closePane(PANE_ID).catch(() => undefined);
  }

  /** Comes back after the confirmation, focused, as the person's press asked. */
  async resume(): Promise<void> {
    if (!this.suspended) return;
    this.suspended = false;
    await this.open(true).catch(() => undefined);
  }

  /** The confirmation finished: a Close instead leaves its undo here, then the board reloads. */
  afterConfirm(text: string, undo: UndoClose | undefined): void {
    this.note(text, "success");
    this.undo = undo;
    if (this.suspended) void this.resume();
    else void this.markWrite().then(() => this.refresh({ direct: true }));
  }

  async undoClose(): Promise<void> {
    const undo = this.undo;
    if (undo === undefined) return;
    this.undo = undefined;
    const ran = await this.run(undoArgv(undo), WRITE_TIMEOUT_MS);
    if (ran.ok) await this.wrote(ran.dir);
    this.note(
      ran.ok
        ? `${undo.label} is back to ${undo.previous}`
        : ran.exitCode === 13
          ? `${undo.label} changed elsewhere since it was closed; nothing was undone`
          : this.failure("the undo", ran),
      ran.ok ? "success" : "warning",
    );
    await this.refresh({ direct: true });
  }

  /**
   * The pane at its body size (T-1B.9): `width` picks the layout tier, and above the prompt or
   * under 12 rows the help, the band settings and the footer's hints are dropped and the inputs
   * move below the board, so the tabs, the board's header and a card come first.
   */
  draw(
    elements: PaneUi,
    frame: PaneFrame,
    helpRegion?: RenderElement,
    tasksRegion?: TasksRegion,
    raster?: RasterElement,
    picture?: SurfacePicture,
  ): RenderElement {
    const ui = styledUi(elements);
    const { Box, Text } = ui;
    if (this.host === undefined) {
      return Box({ children: [Text({ children: "beads-ui starts with the session." })] });
    }
    this.frame = frame;
    this.settleTab();
    const nav = this.navAt(frame);
    const short = isShort(frame.placement, frame.bodyRows);
    const width = this.bodyColumnsAt(frame);
    this.width = width;
    const region = this.clientFaulted ? undefined : tasksRegion;
    const extras = {
      ...(region === undefined ? {} : { client: region }),
      ...(raster === undefined ? {} : { raster }),
      ...(picture === undefined ? {} : { picture }),
    };
    const surface = paneSurface(ui, {
      columns: nav.viewColumns,
      short,
      ...(frame.bodyRows === undefined ? {} : { rows: frame.bodyRows }),
    });
    const inner = paneSurface(
      ui,
      {
        columns: width,
        short,
        ...(frame.bodyRows === undefined
          ? {}
          : { rows: Math.max(1, frame.bodyRows - (this.framesView(frame) ? SECTION_ROWS : 0)) }),
      },
      extras,
    );
    const framed = (content: readonly RenderNode[]) =>
      navFrame(surface, nav, (item) => this.pressNav(item.view), content);
    if (this.store?.ok === false) return framed(this.drawNoStore(ui, this.store, short));
    const view = this.boardViewAt(width);
    const ctx = this.actionContext(width, view);
    const menu =
      this.menuOpen && this.menuOn === "pane" && this.tab !== "tasks"
        ? this.drawMenu(inner, ctx, width, false)
        : undefined;
    const entry = this.views.get(this.tab);
    const content =
      entry?.draw?.(inner) ??
      emptyState(inner, "view-unbuilt", `${entry?.labels.wide ?? this.tab} is not built yet.`);
    const body = section(inner, {
      key: `section:${this.tab}`,
      title: entry === undefined ? this.tab : `${entry.glyph} ${entry.labels.wide}`,
      framed: this.framesView(frame),
      children: [content],
    });
    const controls = entry?.controls?.(surface) ?? [];
    const inputs =
      controls.length === 0
        ? undefined
        : Box({ key: "inputs", flexDirection: "column", children: controls });
    const settings =
      this.bandSettings?.isOpen === true && this.tab !== "settings"
        ? this.bandSettings.draw(ui, colorOf)
        : undefined;
    return framed(
      present<RenderNode>([
        this.drawHeader(ui),
        actionBar(
          surface,
          panelActions(ctx).filter((action) => action.place === "toolbar"),
          (command) => this.runCommand(command),
        ),
        ...this.drawLines(ui, width, view, short),
        menu,
        !short && this.help ? this.drawHelp(surface, helpRegion) : undefined,
        short ? undefined : settings,
        short ? undefined : inputs,
        body,
        short ? settings : undefined,
        short ? inputs : undefined,
        short
          ? undefined
          : Box({
              key: "footer",
              children: [
                Text({
                  dimColor: true,
                  children: footerHints("card").join(` ${glyphOf("text.separator")} `),
                }),
              ],
            }),
      ]),
    );
  }

  /** The nav at a body size, for the view now open (T-2B.1). */
  private navAt(frame: PaneFrame): NavLayout {
    return navLayout(
      frame.width,
      frame.placement,
      frame.bodyRows,
      this.tab,
      frame.bodyColumns,
      this.viewsOn("pane"),
    );
  }

  /** A nav press on either surface: a planned view says so, any other opens. */
  pressNav(view: string): void {
    if (view === "sprint") this.pressPlanned(view);
    else this.setTab(view);
  }

  /**
   * What the drawn view offers (T-2B.4): the toolbar, the view's own controls and the menu read
   * it. `tab` is the view it is for: the open one, or the one a surface draws.
   */
  private actionContext(
    width: number,
    view: BoardView = this.boardViewAt(width),
    tab: string = this.tab,
    on: SurfaceId = "pane",
  ): ActionContext {
    const paged =
      tab === "review"
        ? this.reviewListOn().pages > 1
        : tab === "backlog"
          ? this.backlogViewAt(width).page.pages > 1
          : tab === "board" &&
            (view.unplacedPage.pages > 1 ||
              view.lanes.some((lane) => lane.pages.some((page) => page.pages > 1)));
    const list =
      tab === "tasks" ? this.taskListAt(width, this.frameShort(), this.frame.bodyRows) : undefined;
    return {
      view: tab,
      mine: this.scope === "mine",
      swimlane: this.swimlane,
      sort: sortLabel(this.sort),
      undo: this.undo !== undefined,
      paged,
      lanesPaged: tab === "board" && view.lanePage.pages > 1,
      bandSettings: this.bandSettings !== undefined,
      ...(list?.collapsible === true ? { more: list.moreLabel } : {}),
      ...(this.tasksShown ? {} : { hideTasks: true }),
      nav: this.viewsOn(on),
      ...(tab === "review" ? { review: this.reviewControls() } : {}),
    };
  }

  /** The short-height rule at the frame the pane last drew at (T-1B.9). */
  private frameShort(): boolean {
    return isShort(this.frame.placement, this.frame.bodyRows);
  }

  /**
   * The columns a view draws in at a frame: the view's width beside or under the nav, less its
   * framed section's border and padding (T-2C.12) where the pane is not short.
   */
  private bodyColumnsAt(frame: PaneFrame): number {
    const columns = this.navAt(frame).viewColumns;
    return this.framesView(frame) ? Math.max(1, columns - SECTION_COLUMNS) : columns;
  }

  /**
   * Whether the open view draws in a framed section (T-2C.12): every view but the Board, whose
   * cards are each framed in their status's accent, where the pane is neither short nor in the
   * narrow tier. Below MEDIUM_COLUMNS a frame's four columns are what a control needs (the
   * Review view's sort button takes 40), so the section draws its title alone there.
   */
  private framesView(frame: PaneFrame): boolean {
    return (
      !isShort(frame.placement, frame.bodyRows) &&
      this.tab !== "board" &&
      this.navAt(frame).viewColumns >= MEDIUM_COLUMNS
    );
  }

  /** The options menu as the view now offers it. */
  private menuAt(frame: PaneFrame): MenuView {
    const width = this.bodyColumnsAt(frame);
    const id = this.menuFor;
    const issue =
      id === undefined ? undefined : this.board.issues.find((candidate) => candidate.id === id);
    const name = id === undefined ? undefined : (issue?.displayId ?? id);
    return menuView(this.actionContext(width), name, this.reviewCountOf(id));
  }

  private menuViewOf(ctx: ActionContext): MenuView {
    const id = this.menuFor;
    const issue =
      id === undefined ? undefined : this.board.issues.find((candidate) => candidate.id === id);
    return menuView(
      ctx,
      id === undefined ? undefined : (issue?.displayId ?? id),
      this.reviewCountOf(id),
    );
  }

  /** The options menu; over the Client's rows it is as wide as its widest line (T-2B.5). */
  private drawMenu(
    surface: Surface,
    ctx: ActionContext,
    width: number,
    popup: boolean,
  ): RenderElement {
    const menu = this.menuViewOf(ctx);
    return drawMenu(
      surface,
      menu,
      popup ? menuColumns(menu, width) : width,
      (command) => this.runFromMenu(command),
      () => this.closeMenu(),
    );
  }

  /**
   * The options menu the band's overview draws in place of `view` (D-36, T-2C.8): the same menu,
   * listing what `view` offers, each item run as a press on the band.
   */
  drawBandMenu(surface: Surface, view: string): RenderElement {
    const menu = this.menuViewOf(this.actionContext(surface.columns, undefined, view, "band"));
    return drawMenu(
      surface,
      menu,
      surface.columns,
      (command) => {
        this.menuOpen = false;
        this.runOnBand(command, view);
        this.host?.invalidate();
      },
      () => this.closeMenu(),
    );
  }

  /**
   * The Tasks view's list at a width (T-2B.2); at short height a window round the focused task,
   * within `rows`, the rows the surface has.
   */
  private taskListAt(
    width: number,
    short: boolean,
    rows: number | undefined,
    client = false,
  ): TaskListView {
    return taskListView(this.shown().issues, {
      statuses: this.board.statuses,
      settings: this.panel.settings,
      expanded: this.expanded,
      width: Math.max(
        1,
        width - rowControlColumns(client) - gutterColumns(enabledIndicators(), width),
      ),
      gutter: this.gutterAt(width),
      ...(this.focusedId === undefined ? {} : { focusedId: this.focusedId }),
      windowRows: short ? Math.max(3, (rows ?? SHORT_ROWS) - SHORT_CHROME_ROWS) : TASK_WINDOW_ROWS,
    });
  }

  /**
   * The Tasks view's list on the band (D-36): as many rows as the band's rows leave beside the
   * list's count, its edges and its "+M more", from the first row the band scrolled to.
   */
  private taskListOn(surface: Surface): TaskListView {
    return taskListView(this.shown().issues, {
      statuses: this.board.statuses,
      settings: this.panel.settings,
      expanded: this.expanded,
      width: Math.max(
        1,
        surface.columns -
          rowControlColumns(false) -
          gutterColumns(enabledIndicators(), surface.columns),
      ),
      gutter: this.gutterAt(surface.columns),
      windowRows: Math.max(1, (surface.rows ?? SHORT_ROWS) - BAND_LIST_CHROME_ROWS),
      windowStart: surface.scroll?.start ?? 0,
    });
  }

  /**
   * The Client path (T-2B.5): the rows as the Client's props, the room it leaves under the row
   * the menu is about, and the column the menu opens at, kept inside the view.
   */
  private tasksClient(
    list: TaskListView,
    ctx: ActionContext,
    width: number,
    region: TasksRegion,
  ): TaskListClient {
    const menu = this.menuOpen ? this.menuViewOf(ctx) : undefined;
    const menuWidth = menu === undefined ? 0 : menuColumns(menu, width);
    const built = taskClientProps(list, ctx, {
      ...(this.focusedId === undefined ? {} : { selected: this.focusedId }),
      ...(menu === undefined || this.menuFor === undefined
        ? {}
        : { gapAfter: this.menuFor, gapRows: menuRows(menu) }),
      selectedColor: colorOf("surface.focus"),
    });
    const props = {
      ...built,
      rows: built.rows.map((row, i) => {
        const cells = list.rows[i]?.gutter ?? [];
        const spans = gutterSpans(cells).map((span) => ({ ...span, text: glyphText(span.text) }));
        return {
          ...row,
          label: glyphText(row.label),
          ...(spans.length === 0 ? {} : { gutter: spans }),
        };
      }),
    };
    this.clientProps = props;
    const labelWidth = Math.max(1, width - rowControlColumns(true));
    return {
      region: region(props, labelWidth, props.rows.length + props.gapRows),
      gapRows: props.gapRows,
      menuLeft: Math.max(0, Math.min(this.menuX ?? 0, width - menuWidth)),
      menuWidth,
    };
  }

  /**
   * The Tasks view (T-2B.2, D-35) on any surface: the task list component from the pane's state,
   * its Client where the surface mounts one, and the options menu under the row it is about.
   */
  drawTasks(surface: Surface): RenderElement {
    if (!this.board.loaded) return this.drawUnread(surface, "tasks");
    const width = surface.columns;
    const ctx = this.actionContext(width, undefined, "tasks");
    const region = surface.client;
    const band = surface.id === "band";
    const menu =
      this.menuOpen && !band && this.menuOn === "pane"
        ? this.drawMenu(surface, ctx, width, region !== undefined)
        : undefined;
    const session = this.stores.sessionName;
    const list = band
      ? this.taskListOn(surface)
      : this.taskListAt(width, surface.short, surface.rows, region !== undefined);
    const bandOpen = band ? this.onBandOpen : undefined;
    const empty =
      this.scope === "mine" && session !== undefined
        ? `No task in progress, blocked or open is assigned to ${session}; a shows every owner's.`
        : "No task is in progress, blocked or open.";
    return taskList(surface, list, {
      color: colorOf,
      empty,
      handlers: {
        open: (id) => (bandOpen === undefined ? void this.openDetailFor(id) : bandOpen(id)),
        menu: (id) => void this.toggleMenu(id, undefined, band ? "band" : "pane", "tasks"),
        more: () => this.toggleExpanded(),
      },
      ...(this.menuFor === undefined ? {} : { menuFor: this.menuFor }),
      ...(menu === undefined ? {} : { menu }),
      ...(region === undefined ? {} : { client: this.tasksClient(list, ctx, width, region) }),
    });
  }

  /**
   * Each view's surfaces row (D-35): every built view but Settings, whose own row would take
   * Settings off the surface it was set from; `[surfaces]` still sets it.
   */
  private surfaceRows(): SurfaceRow[] {
    return this.views
      .all()
      .filter((entry) => !entry.planned && entry.view !== "settings")
      .map((entry) => ({
        view: entry.view,
        label: entry.labels.wide,
        setting: surfaceOf(entry, this.panel.surfaces),
      }));
  }

  /** The board's issues as the row indicators read them (D-41): by id and by parent. */
  indicatorRead(): IndicatorRead {
    const issues = this.board.issues;
    if (this.indicatorMemo?.issues !== issues) {
      this.indicatorMemo = { issues, read: indicatorRead(issues) };
    }
    return this.indicatorMemo.read;
  }

  /** Each row's indicator gutter on a view `columns` wide, from the board's read. */
  private gutterAt(columns: number): (issue: Issue) => ReturnType<typeof gutterFor> {
    const read = this.indicatorRead();
    return (issue) => gutterFor(issue, read, columns);
  }

  /** The gutter of the board's issue `id`, or none when the board does not hold it. */
  private gutterOfId(id: string, columns: number): ReturnType<typeof gutterFor> {
    const issue = this.indicatorRead().byId.get(id);
    return issue === undefined ? [] : this.gutterAt(columns)(issue);
  }

  /** Settings (T-2B.8, D-35): the panel's, each view's surfaces, the indicators and the band's. */
  private drawSettingsView(surface: Surface): RenderElement {
    const band = this.bandSettings;
    const view = settingsView(
      this.panel.settings,
      band?.settings ?? DEFAULT_BAND_SETTINGS,
      settingsOptionRoom(surface.columns),
      this.surfaceRows(),
      legendOf(INDICATORS.built()).map((line) => ({ ...line, on: indicatorOn(line.id) })),
    );
    const ui = surface.ui as PaneUi;
    return drawSettings(surface, view, {
      color: colorOf,
      problems: this.panel.problems,
      fromFile: this.panel.fromFile,
      ...(this.settingsNotice === undefined ? {} : { notice: this.settingsNotice }),
      ...(band === undefined
        ? {}
        : {
            band: {
              block: () => band.draw(ui, colorOf, { saveButton: false }),
              lines: () => band.lines(ui, colorOf, { saveButton: false }),
            },
          }),
      handlers: {
        shown: (text) => void this.setShown(text),
        choose: (key, value) => void this.chooseSetting(key, value),
        save: () => void this.saveSettings(),
      },
    });
  }

  /**
   * The Timeline (T-2B.9): the store's epics and milestones, closed ones included, by due date;
   * on Mine only the session's own (D-29). Today is the day of the last read. Raster bars where
   * the surface has a Raster, Text rows elsewhere, in a window of rows the pane's body holds that
   * follows the focus; on the band every item, in the band's own window.
   */
  private drawTimeline(surface: Surface): RenderElement {
    if (!this.board.loaded) return this.drawUnread(surface, "timeline");
    const width = surface.columns;
    const view = timelineView(this.scoped(this.timelineIssues()), {
      statuses: this.board.statuses,
      ...(this.board.loadedAt === undefined ? {} : { today: this.board.loadedAt }),
    });
    const nav = this.navAt(this.frame);
    const picture =
      surface.picture === undefined || windowed(surface)
        ? undefined
        : timelinePicture(view, {
            columns: width,
            overrides: themeOverrides(),
            ...(this.board.loadedAt === undefined ? {} : { today: this.board.loadedAt }),
          });
    const pictureRows =
      picture === undefined ? 0 : surface.picture?.form === "alt" ? 1 : picture.rows;
    const room =
      (this.frame.bodyRows ?? WANTED_ROWS) -
      TIMELINE_CHROME_ROWS -
      pictureRows -
      (surface.short ? 0 : SECTION_ROWS) -
      (nav.kind === "side" ? 0 : nav.rows.length);
    const perItem = surface.raster !== undefined && timelinePlacement(width) === "above" ? 2 : 1;
    const layout = timelineLayout(
      view,
      width,
      windowed(surface)
        ? {}
        : {
            ...(this.focusedId === undefined ? {} : { focusedId: this.focusedId }),
            rows: Math.min(TASK_WINDOW_ROWS, Math.max(3, Math.floor(room / perItem))),
          },
    );
    const session = this.stores.sessionName;
    const mineEmpty =
      this.scope === "mine" &&
      session !== undefined &&
      view.items.length + view.undated.length === 0;
    return timeline(
      surface,
      mineEmpty
        ? {
            ...layout,
            emptyLine: truncate(
              `No epic or milestone is assigned to ${session}; a shows every owner's.`,
              width,
            ),
          }
        : layout,
      {
        open: (id) => void this.openOn(surface, id),
        ...(picture === undefined ? {} : { picture }),
      },
    );
  }

  /** The board's column groups, how many sit on a row, and the width each gets. */
  private layout(width: number): { groups: string[]; perRow: number; groupWidth: number } {
    const groups = STATUS_CATEGORIES.filter((category) =>
      this.board.statuses.some((status) => status.category === category),
    );
    return { groups, ...groupLayout(width, groups.length) };
  }

  /** The board as core pages it, at the pages the person stepped to. */
  /** The board as core pages it; `columnWidth` cuts the cards' strings, a column's by default. */
  private boardViewAt(width: number, columnWidth?: number): BoardView {
    return boardView(this.shown(), {
      columnWidth: columnWidth ?? this.layout(width).groupWidth - 1 - CARD_FRAME_COLUMNS,
      swimlane: this.swimlane,
      softWipLimit: this.config.config.softWipLimit,
      filter: this.filter.filter,
      sort: this.sort,
      pageLimit: BOARD_PAGE_LIMIT,
      pages: this.cellPages,
      lanePage: this.lanePage,
      unplacedPage: this.unplacedPage,
      ...(this.readyIds === undefined ? {} : { readyIds: this.readyIds }),
    });
  }

  private line(ui: PaneUi, key: string, text: string, token: Token): RenderElement {
    return ui.Box({ key, children: [ui.Text({ color: colorOf(token), children: text })] });
  }

  /**
   * The header bar (T-2C.12): the store and its read time on the header's fill, cut at the view's
   * edge; the nav draws the views beside it.
   */
  private drawHeader(ui: PaneUi): RenderElement {
    const { Text } = ui;
    const resolved = this.store?.ok === true;
    const store = Text({
      wrap: "truncate-end",
      children: [
        Text({
          ...weight("heading"),
          children: truncate(this.store === undefined ? "" : storeLabel(this.store), 40),
        }),
        "  ",
        Text({
          ...weight("meta"),
          children: !resolved
            ? ""
            : this.board.loadedAt === undefined
              ? `loading${MORE}`
              : asOf(this.board.loadedAt),
        }),
        ...(this.unsynced.length === 0
          ? []
          : [
              "  ",
              Text({
                color: colorOf("warning"),
                children: `unsynced with the pair: ${this.unsynced.join(", ")}`,
              }),
            ]),
      ],
    });
    return headerBar(ui, [store]);
  }

  /** D-24's empty state: what the pane looked for, and the line that points it at a store. */
  private drawNoStore(
    ui: PaneUi,
    store: Extract<StoreResolution, { ok: false }>,
    short: boolean,
  ): RenderElement[] {
    const { Box, Text } = ui;
    return present<RenderElement>([
      this.drawHeader(ui),
      ...this.config.problems.map((problem, i) => this.line(ui, `config:${i}`, problem, "warning")),
      this.notice === undefined
        ? undefined
        : this.line(ui, "notice", this.notice.text, this.notice.token),
      Box({
        key: "no-store",
        flexDirection: "column",
        ...(short
          ? {}
          : { borderStyle: "round", borderColor: colorOf("warning"), paddingX: SPACE.tight }),
        children: [
          Text({
            ...weight("heading"),
            children: "beads-ui found no Beads store for this session.",
          }),
          ...store.tried.map((line) => Text({ children: `- ${line}` })),
          ...store.fix.map((line, i) =>
            i === 0
              ? Text({ children: line })
              : Text({ color: colorOf("accent"), children: `  ${line}` }),
          ),
        ],
      }),
    ]);
  }

  /**
   * The lines over the view: the config's problems, notices and the undo line, and the error
   * state of a refresh that failed over a board the pane kept (T-2C.12). Before a first board the
   * views fed by it draw that error state themselves, and an empty Board or Backlog draws Mine's
   * empty line as its own empty state.
   */
  private drawLines(ui: PaneUi, width: number, view: BoardView, short: boolean): RenderElement[] {
    const filterLine =
      this.filter.error === undefined ? view.filterLine : describeFilterError(this.filter.error);
    const session = this.stores.sessionName;
    const onBoard = this.tab === "board" || this.tab === "backlog";
    const fedByBoard = onBoard || this.tab === "tasks" || this.tab === "timeline";
    const ownOpen =
      this.scope === "mine" && session !== undefined && this.board.loaded
        ? this.shown().issues.filter((issue) => issue.status !== "closed").length
        : undefined;
    const allOpen = this.board.issues.filter((issue) => issue.status !== "closed").length;
    return present([
      ...this.config.problems.map((problem, i) => this.line(ui, `config:${i}`, problem, "warning")),
      this.tab === "board" && ownOpen === 0 && cardsOf(view) > 0
        ? this.line(
            ui,
            "mine-empty",
            `No open issues are assigned to ${session}; a shows all ${allOpen} open.`,
            "text.dim",
          )
        : undefined,
      short && this.help ? this.line(ui, "help-short", SHORT_HELP_TEXT, "text.dim") : undefined,
      onBoard && !short && this.boardSkipped !== undefined
        ? this.line(
            ui,
            "board-skipped",
            `Read from bd, not the host snapshot: ${this.boardSkipped}`,
            "text.dim",
          )
        : undefined,
      view.errorLine === undefined || (fedByBoard && !this.board.loaded)
        ? undefined
        : errorState({ ui, short }, "error-line", view.errorLine),
      view.conflictLine === undefined
        ? undefined
        : this.line(ui, "conflict-line", view.conflictLine, "conflict"),
      filterLine === undefined ? undefined : this.line(ui, "filter-line", filterLine, "warning"),
      this.notice === undefined
        ? undefined
        : this.line(ui, "notice", this.notice.text, this.notice.token),
      ...this.pendingIds.map((pending) => {
        const error = this.pendingErrors[pending.id];
        return this.line(
          ui,
          `pending-id:${pending.id}`,
          `${pending.id} has no display id yet${error === undefined ? "" : ` (${error})`}; writing ${pending.displayId} again on the next refresh`,
          "warning",
        );
      }),
      this.undo === undefined
        ? undefined
        : this.line(ui, "undo-line", undoView(this.undo, width).line, "accent"),
    ]);
  }

  /**
   * The Filter field (the Board and Backlog only) and the quick-add New field: the controls the
   * Tasks view, the Board and the Backlog draw outside their bodies, on either surface.
   */
  private drawInputs(surface: Surface, withFilter: boolean): RenderNode[] {
    const filter = field(surface, {
      key: "filter",
      label: "Filter",
      placeholder: FILTER_KEYS.map((key) => `${key}:`).join(" "),
      value: this.filter.text,
      submitLabel: "filter",
      onSubmit: (value) => this.submitFilter(value),
    });
    const quickAdd = field(surface, {
      key: "quickadd",
      label: "New",
      placeholder: "title p0-p4 type:task @assignee +label due:YYYY-MM-DD sprint:name",
      value: this.quickAddText,
      submitLabel: "create",
      onSubmit: (value) => void this.quickAdd(value),
    });
    return [...(withFilter ? [fitted(surface, 0, filter)] : []), fitted(surface, 0, quickAdd)];
  }

  /** The help's parts (T-1.1): every key, the grammars, the legend and the band's line. */
  private helpParts(): HelpPart[] {
    const keys = COMMANDS.map((command) => {
      const { binding } = command;
      const key =
        binding.kind === "hotkey" ? binding.key : binding.kind === "input" ? binding.hint : "Esc";
      const scope =
        command.scope === "card"
          ? " (focused card)"
          : command.scope === "confirm"
            ? " (delete confirmation)"
            : "";
      return `${key}: ${command.label}${scope}`;
    });
    const text = (line: string): HelpPart => ({ kind: "text", text: line });
    return [
      { kind: "title", text: "Keys" },
      ...keys.map(text),
      text(
        "Tab walks the controls; on a card, Move to opens with Enter and the arrows pick a status.",
      ),
      text("Quick-add: title words plus p0-p4, type:, @assignee, +label, due:, sprint:"),
      text(`Filter keys: ${FILTER_KEYS.join(", ")}`),
      text(
        `Review view filter keys: ${REVIEW_FILTER_KEYS.join(", ")}, and free text; it opens on ${DEFAULT_REVIEW_FILTER}`,
      ),
      { kind: "title", text: LEGEND_TITLE },
      ...legendLines().map(text),
      { kind: "title", text: "Focus, hide and show" },
      ...USAGE_LINES.map(text),
      { kind: "code", text: KEYBINDINGS_BLOCK },
      text(
        `The band above the prompt: [bd] counts your own issues in every store; a firstmate's [bd][all] counts every owner's, with [fm] its own. "N unsynced" means N stores are out of step with the pair, named in the header. A line ending ${PARTIAL_GLYPH} is partial: a store could not be read. ${DIRECT_GLYPH} means this session read the counts itself because the host refresher is not running. g opens the band settings.`,
      ),
      { kind: "text", key: "columns", text: `Columns: ${STATUS_CATEGORIES.join(", ")}` },
    ];
  }

  /** The help on either surface: framed in the pane, in the band's window on the band. */
  drawHelp(surface: Surface, helpRegion?: RenderElement): RenderElement {
    return help(surface, this.helpParts(), helpRegion);
  }

  /**
   * What a view fed by the board read draws before it holds a board (T-2C.12): the error state
   * when the read failed, keyed as the error line the pane draws over a board it kept, else the
   * loading line.
   */
  private drawUnread(surface: Surface, key: string): RenderElement {
    const failed = this.boardViewAt(surface.columns).errorLine;
    if (failed !== undefined) return errorState(surface, "error-line", failed);
    return readingState(surface, key, `reading the store${MORE}`);
  }

  /**
   * The empty state of the Board and the Backlog (T-2C.12): why nothing is drawn and what to do,
   * the scope's own line when Mine holds nothing open.
   */
  private drawListEmpty(surface: Surface, key: string, what: string): RenderElement {
    const session = this.stores.sessionName;
    if (this.filter.text.trim() !== "") {
      return emptyState(
        surface,
        key,
        `No ${what} matches the filter.`,
        "Clear the Filter field to show every one.",
      );
    }
    if (this.scope === "mine" && session !== undefined) {
      const allOpen = this.board.issues.filter((issue) => issue.status !== "closed").length;
      return emptyState(
        surface,
        "mine-empty",
        `No open issues are assigned to ${session}; a shows all ${allOpen} open.`,
      );
    }
    return emptyState(
      surface,
      key,
      `No ${what} in this store yet.`,
      "Type a title in New to add one.",
    );
  }

  /**
   * The Board (T-1.1, T-2C.12) on either surface: before a read the loading or error state, with
   * no card the empty state, else its lanes, cells and pagers. On the band each card's strings
   * are cut to the band's width, not a column's.
   */
  private drawBoard(surface: Surface): RenderElement {
    const width = surface.columns;
    const band = windowed(surface);
    const view = this.boardViewAt(width, band ? width : undefined);
    if (view.loading) return this.drawUnread(surface, "board");
    const empty =
      cardsOf(view) === 0 && view.lanePage.total <= 1
        ? this.drawListEmpty(surface, "board-empty", "issue")
        : undefined;
    const { groups, perRow, groupWidth } = this.layout(width);
    const gutterWidth = band ? width : this.width;
    return board(surface, {
      view,
      ...(empty === undefined ? {} : { empty }),
      groups,
      perRow,
      groupWidth,
      unplacedWidth: this.width,
      statusOf: (id) => this.board.issues.find((issue) => issue.id === id)?.status ?? "",
      gutterOf: (id) => this.gutterOfId(id, gutterWidth),
      handlers: {
        move: (id, to) => void this.move(id, to),
        open: (id) => void this.openOn(surface, id),
        stepCell: (key, delta) => this.stepCell(key, delta),
        stepLanes: (delta) => this.stepLanes(delta),
      },
    });
  }

  /**
   * The Backlog as core pages it, at the page the person stepped to, with its columns sized to
   * the page drawn: the display id, type and assignee columns take their longest value up to a
   * cap, so a value that fits is drawn whole, and the title takes the rest of the width.
   */
  private backlogViewAt(width: number): BacklogView & BacklogColumns {
    const wide = width >= 90;
    const view = backlogView(this.shown().issues, {
      statuses: this.board.statuses,
      filter: this.filter,
      sort: this.sort,
      titleWidth: Number.POSITIVE_INFINITY,
      idWidth: Number.POSITIVE_INFINITY,
      pageSize: BACKLOG_PAGE_SIZE,
      page: this.backlogPage,
      ...(this.readyIds === undefined ? {} : { readyIds: this.readyIds }),
    });
    const longest = (values: readonly string[]) => Math.max(1, ...values.map(textWidth));
    const idCap = Math.max(10, Math.floor(width * (wide ? 0.28 : 0.3)));
    const idWidth = Math.min(idCap, longest(view.rows.map((row) => row.displayId)));
    const typeWidth = wide ? Math.min(12, longest(view.rows.map((row) => row.type))) : 0;
    const assigneeWidth = wide
      ? Math.min(24, longest(view.rows.map((row) => assigneeLabel(row.assignee))))
      : 0;
    const fixed =
      gutterColumns(enabledIndicators(), width) +
      (wide ? 3 + idWidth + typeWidth + assigneeWidth + 10 + 8 + 6 : 3 + idWidth + 6 + 3);
    const titleWidth = Math.max(10, width - fixed);
    return {
      ...view,
      rows: view.rows.map((row) => ({
        ...row,
        displayId: truncate(row.displayId, idWidth),
        type: truncate(row.type, typeWidth),
        assignee: truncate(assigneeLabel(row.assignee), assigneeWidth),
        title: truncate(row.title, titleWidth),
      })),
      wide,
      idWidth,
      typeWidth,
    };
  }

  /**
   * Steps the Backlog's page, wrapping at the ends. When `refocus`, the focus ring moves onto the
   * new page's first row, as the row that held it is no longer drawn.
   */
  async stepBacklog(delta: number, refocus = false): Promise<void> {
    const { page } = this.backlogViewAt(this.width);
    this.backlogPage = stepPage(page.page, page.pages, delta);
    this.clearHint();
    this.host?.invalidate();
    const first = this.backlogViewAt(this.width).rows[0];
    if (!refocus || first === undefined) return;
    this.focusedId = first.id;
    await this.host?.focus(PANE_ID, `open:${first.id}`).catch(() => undefined);
  }

  /**
   * The Backlog (T-2C.12) on either surface: before a read the loading or error state, else its
   * count, its rows and its pager, with no row the empty state.
   */
  private drawBacklog(surface: Surface): RenderElement {
    if (!this.board.loaded) return this.drawUnread(surface, "backlog");
    const width = surface.columns;
    return backlog(surface, {
      view: this.backlogViewAt(width),
      sort: sortLabel(this.sort),
      empty: this.drawListEmpty(surface, "backlog-empty", "open issue"),
      gutterOf: (id) => this.gutterOfId(id, width),
      handlers: {
        open: (id) => void this.openOn(surface, id),
        step: (delta) => void this.stepBacklog(delta),
      },
    });
  }

  /**
   * The Detail (T-1.3) on either surface: the reader over it while an item opened from it is
   * read in the pane, else the issue open in it with its Review section (D-40, T-2C.5), above
   * its description and unasked, its fields, text, dependencies, history and comments. On the
   * band a review item opens in the pane's reader.
   */
  private drawDetail(surface: Surface): RenderElement {
    const band = windowed(surface);
    const reader = !band && this.readerOn === "detail" ? this.drawReader(surface) : undefined;
    if (reader !== undefined) return reader;
    const width = surface.columns;
    const wide = !band && width >= 90;
    const left = wide ? Math.floor(width * 0.45) : width;
    const id = this.detailId;
    const issue = this.detail?.issue;
    const section = issue === undefined ? undefined : this.reviewSectionOf(issue);
    return detail(surface, {
      id,
      view:
        this.detail === undefined
          ? undefined
          : detailView(this.detail, { issues: this.board.issues, width, fieldWidth: left }),
      ...(this.detailError === undefined ? {} : { error: this.detailError }),
      statuses: this.board.statuses.map((status) => status.name),
      types: [...ISSUE_TYPES, ...this.board.issues.map((one) => one.type)],
      wide,
      fieldColumns: left,
      ...(section === undefined
        ? {}
        : {
            review: {
              section,
              actions: {
                open: (path) =>
                  band
                    ? void this.openOrFocus().then(() => this.openReview(path))
                    : void this.openReview(path),
                page: (delta) => {
                  this.reviewPage = Math.max(0, this.reviewPage + delta);
                  this.host?.invalidate();
                },
              },
            },
          }),
      comments: commentsView(id ?? "", this.comments ?? [], { width }),
      ...(this.commentsError === undefined ? {} : { commentsError: this.commentsError }),
      commentDraft: this.commentDraft,
      commentSaving: this.commentSaving,
      ...(this.commentError === undefined ? {} : { commentError: this.commentError }),
      handlers: {
        edit: (field, value) => void this.edit(field, value),
        comment: (text) => void this.addComment(text),
      },
    });
  }

  /** The Review section's model for `issue`, as both surfaces draw it. */
  reviewSectionOf(issue: Issue, comments: readonly Comment[] | undefined = this.comments) {
    const known = (id: string) => this.board.issues.find((one) => one.id === id);
    const note = this.review.note;
    return reviewSection({
      issue,
      items: this.review.items,
      comments: comments ?? [],
      configured: this.review.configured,
      page: this.reviewPage,
      ...(note === undefined ? {} : { note }),
      known,
    });
  }

  /**
   * Opens a held item in the reader (T-2C.5), over the Detail or, from the Review view, over
   * that view (T-2C.6).
   */
  async openReview(path: string, on: "detail" | "review" = "detail"): Promise<void> {
    if (this.review.item(path) === undefined) await this.review.load().catch(() => undefined);
    this.readerOn = on;
    this.setTab(on);
    await this.reader.open(path);
    void this.host?.focus(PANE_ID, ANSWER_KEY).catch(() => undefined);
  }

  private closeReader(): void {
    this.reader.close();
    void this.host?.focus(PANE_ID, `tab:${this.tab}`).catch(() => undefined);
  }

  /**
   * Go to issue: the reader closes onto the Detail of the item's issue, the joined one or its
   * task, and onto the Detail already open when that is the item's.
   */
  private async goToIssue(): Promise<void> {
    const item = this.reader.state?.item;
    this.reader.close();
    if (item === undefined) return;
    const target = item.issue?.id ?? (item.task === "none" ? undefined : item.task);
    const open = this.detail?.issue;
    if (target === undefined) return;
    if (target === open?.id || target === open?.displayId) {
      this.setTab("detail");
      return;
    }
    await this.openDetailFor(target);
  }

  /** The reader on `surface`, when an item is open in it. */
  private drawReader(surface: Surface): RenderElement | undefined {
    const reading = this.reader.state;
    if (reading === undefined) return undefined;
    return reviewReader(surface, reading, {
      step: (delta) => this.reader.step(delta),
      answer: (text) => void this.reader.answer(text),
      type: (text) => this.reader.type(text),
      send: () => void this.reader.send(),
      issue: () => void this.goToIssue(),
      close: () => this.closeReader(),
    });
  }

  /** The session is the firstmate (D-30): its Review view lists its whole pair. */
  get firstmate(): boolean {
    const session = this.stores.sessionName;
    return session !== undefined && isFirstmate(session);
  }

  /**
   * Reads the review snapshot and hands the row indicators the pair's open, current items by
   * task (T-2C.7), so every row on both surfaces draws from the same read.
   */
  private async loadReview(): Promise<void> {
    await this.review.load().catch(() => undefined);
    const index = this.review.configured ? openReviewIndex(this.review.items) : undefined;
    if (setReviewIndex(index)) this.host?.invalidate();
  }

  /** How many open, current review items are about the board's issue `id` (T-2C.7). */
  private reviewCountOf(id: string | undefined): number {
    if (id === undefined) return 0;
    const issue = this.board.issues.find((one) => one.id === id) ?? this.detail?.issue;
    return issue?.id === id ? reviewItemsOf(issue).length : 0;
  }

  /** The options menu's review row: the task's Detail, then its first open item in the reader. */
  private async openFirstReview(): Promise<void> {
    const id = this.menuFor;
    const issue = id === undefined ? undefined : this.board.issues.find((one) => one.id === id);
    const first = issue === undefined ? undefined : reviewItemsOf(issue)[0];
    if (issue === undefined || first === undefined) return;
    await this.openDetailFor(issue.id);
    await this.openReview(first.path);
  }

  /** The Review view's controls as the menu lists them (T-2C.6). */
  private reviewControls(): { sort: string; group: string; scope?: string } {
    const view = this.reviewListOn();
    return {
      sort: view.sort,
      group: view.group,
      ...(view.scope === undefined ? {} : { scope: view.scope.label }),
    };
  }

  /**
   * The Review view's model (T-2C.6) at `columns`, `pageItems` to a page: the pair's items the
   * session's scope keeps (D-38), through its filter, sort and group.
   */
  reviewListOn(on: SurfaceId = "pane", pageItems = REVIEW_LIST_PAGE_ITEMS): ReviewListView {
    const snapshot = this.review.snapshot;
    const note = this.review.note;
    const titles = (id: string) => this.board.issues.find((one) => one.id === id)?.title;
    const scope: ReviewScope = this.firstmate ? this.reviewScope : "mine";
    return reviewListView({
      scoped: scopedItems(this.review.items, {
        session: this.stores.sessionName,
        host: snapshot?.host ?? "",
        scope,
      }),
      scope,
      firstmate: this.firstmate,
      pair: snapshot?.pair ?? [],
      filter: this.reviewFilter,
      sort: this.reviewSort,
      group: this.reviewGroup,
      page: this.reviewPages[on],
      pageItems,
      configured: this.review.configured,
      ...(snapshot === undefined ? {} : { readAt: snapshot.readAt }),
      ...(note === undefined ? {} : { note }),
      titleOf: titles,
    });
  }

  /**
   * The Review view (T-2C.6, D-35) on either surface: the list, or the reader over it while an
   * item opened from it is read. On the band a page holds what its rows leave beside the view's
   * heading, controls, filter and pager, and an item opens in the pane's reader.
   */
  drawReviewView(surface: Surface): RenderElement {
    const band = surface.id === "band";
    if (!band && this.readerOn === "review") {
      const reader = this.drawReader(surface);
      if (reader !== undefined) return reader;
    }
    const per = band
      ? Math.max(1, (surface.rows ?? SHORT_ROWS) - REVIEW_CHROME_ROWS)
      : REVIEW_LIST_PAGE_ITEMS;
    const view = this.reviewListOn(surface.id, per);
    const inPane = () => {
      this.setTab("review");
      void this.openOrFocus();
    };
    return reviewList(surface, view, this.reviewFilter.text, {
      open: (path) =>
        band
          ? void this.openOrFocus().then(() => this.openReview(path, "review"))
          : void this.openReview(path, "review"),
      filter: (text) => this.submitReviewFilter(text),
      ...(view.scope === undefined ? {} : { scope: () => this.toggleReviewScope() }),
      sort: () => this.cycleReviewSort(),
      group: () => this.cycleReviewGroup(),
      page: (delta) => this.stepReviewPage(delta, surface.id, per),
      ...(band ? { elsewhere: inPane } : {}),
    });
  }

  submitReviewFilter(text: string): void {
    this.reviewFilter = submitReviewFilter(this.reviewFilter, text);
    this.reviewPages = { pane: 0, band: 0 };
    this.host?.invalidate();
  }

  /** The firstmate's key (`a`) on the Review view: its pair's items, or its own, and back. */
  toggleReviewScope(): void {
    if (!this.firstmate) {
      this.hint(REVIEW_SCOPE_HINT);
      this.host?.invalidate();
      return;
    }
    this.reviewScope = this.reviewScope === "pair" ? "mine" : "pair";
    this.reviewPages = { pane: 0, band: 0 };
    this.clearHint();
    this.host?.invalidate();
  }

  cycleReviewSort(): void {
    this.reviewSort = nextOf(REVIEW_SORTS, this.reviewSort);
    this.reviewPages = { pane: 0, band: 0 };
    this.host?.invalidate();
  }

  cycleReviewGroup(): void {
    this.reviewGroup = nextOf(REVIEW_GROUPS, this.reviewGroup);
    this.reviewPages = { pane: 0, band: 0 };
    this.host?.invalidate();
  }

  /** Steps the Review view's page on `on`, wrapping at the ends; each surface keeps its own. */
  stepReviewPage(delta: number, on: SurfaceId = "pane", per = REVIEW_LIST_PAGE_ITEMS): void {
    const { page, pages } = this.reviewListOn(on, per);
    this.reviewPages = { ...this.reviewPages, [on]: stepPage(page, pages, delta) };
    this.host?.invalidate();
  }
}
