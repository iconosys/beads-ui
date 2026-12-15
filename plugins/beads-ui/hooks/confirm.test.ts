import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { describe, expect } from "claude-code/testing";
import { wakeFileName } from "../core/src/index.js";
import cascadePreview from "../core/test/fixtures/bd-delete-cascade-dry-run.json.js";
import leafText from "../core/test/fixtures/bd-delete-dry-run-leaf.txt.js";
import listText from "../core/test/fixtures/bd-list-all-brief.json.js";
import { CONFIRM_ID, PANE_ID, PLUGIN_NAME } from "./register.js";
import { test } from "./tests/kit.js";
import {
  CWD,
  DEPENDENTS_STDERR,
  exit,
  ok,
  onBoard,
  PANE_PROPS,
  SESSION,
  SHOW,
  STATE_DIR,
  SURFACES,
  VIEWPORT,
  type WorldOptions,
  world,
} from "./tests/world.js";

const mount = ($: Engine, requestId: string, surface: "terminal" | "desktop" = "terminal") =>
  $.ui
    .mount({
      plugin: PLUGIN_NAME,
      surface,
      component: "Pane",
      props: PANE_PROPS,
      requestId,
      viewport: VIEWPORT,
    })
    .then((ui) => (requestId === PANE_ID ? onBoard(ui) : ui));

const tabTo = ($: Engine, element: string) =>
  $.ui.focus({
    component: "Pane",
    requestId: PANE_ID,
    plugin: PLUGIN_NAME,
    element,
    origin: { kind: "person" },
  } as never);

/** The pane open, the card for `id` focused, and x pressed: the delete confirmation open. */
async function deleting(
  $: Engine,
  on: On,
  id: string,
  options: WorldOptions = {},
  surface: "terminal" | "desktop" = "terminal",
) {
  const w = world(on, options);
  await $.session.start(SESSION);
  await $.command.run(SHOW);
  await w.clock.settle();
  const pane = await mount($, PANE_ID, surface);
  await tabTo($, `move:${id}`);
  const before = w.keys().length;
  await pane.press({ key: "delete" });
  await w.clock.settle();
  const confirm = await mount($, CONFIRM_ID, surface);
  return { w, pane, confirm, since: () => w.keys().slice(before) };
}

const forced = (keys: readonly string[]) => keys.filter((key) => key.includes("--force"));

const closedList = () =>
  ok(
    JSON.stringify(
      (JSON.parse(listText) as { id: string; status: string }[]).map((issue) =>
        issue.id === "BU-mg2.3" ? { ...issue, status: "closed" } : issue,
      ),
    ),
  );

describe("the delete confirmation", () => {
  for (const surface of SURFACES) {
    test(`should open a focused pane with bd delete --dry-run output and Close instead before any write on ${surface}`, async ($, on) => {
      const { w, confirm, since } = await deleting($, on, "BU-2zw", {}, surface);

      expect(w.opened.find((open) => open.id === CONFIRM_ID)).toMatchObject({
        focus: true,
        closeOnEscape: true,
        holdToasts: true,
      });
      expect(w.closed).toEqual([PANE_ID]);
      expect(since()[0]).toBe("bd delete BU-2zw --dry-run");
      expect(forced(since())).toEqual([]);
      expect((await confirm.find({ type: "Code" }))?.props.source).toBe(leafText);
      expect((await confirm.find({ key: "close-instead" }))?.props.label).toBe("Close instead");
      expect((await confirm.find({ key: "close-instead" }))?.props.hotkey).toBe("c");
    });
  }

  test("should require the display id typed before enabling Delete with --cascade when the dry run lists dependents", async ($, on) => {
    const { confirm, since } = await deleting($, on, "BU-mg2.3");

    expect(since()).toEqual([
      "bd delete BU-mg2.3 --dry-run",
      "bd delete BU-mg2.3 --cascade --dry-run",
    ]);
    expect((await confirm.find({ key: "confirm-dependents" }))?.text).toMatch(
      /^10 dependents would be deleted with --cascade/,
    );
    expect(await confirm.find({ key: "delete" })).toBeUndefined();

    await confirm.input({ key: "typed-id", text: "BU-mg2.3", kind: "change" });
    expect(await confirm.find({ key: "delete" })).toBeUndefined();
    expect(forced(since())).toEqual([]);

    await confirm.input({ key: "typed-id", text: "BU-beads-ui-claude-code-aeyb", kind: "change" });
    expect((await confirm.find({ key: "delete" }))?.props.label).toBe("Delete with --cascade");

    await confirm.press({ key: "delete" });

    expect(since().slice(2, 4)).toEqual([
      "bd delete BU-mg2.3 --cascade --dry-run",
      "bd delete BU-mg2.3 --cascade --force",
    ]);
  });

  test("should run bd close and never bd delete when Close instead is chosen", async ($, on) => {
    const { w, pane, confirm, since } = await deleting($, on, "BU-mg2.3");

    await confirm.press({ key: "close-instead" });
    expect((await confirm.find({ key: "close-reason" }))?.props.value).toBe("done: ");
    expect(since().some((key) => key.startsWith("bd close "))).toBe(false);
    await confirm.input({ key: "close-reason", text: "done: ", kind: "submit" });
    expect(since().some((key) => key.startsWith("bd close "))).toBe(false);
    await confirm.input({ key: "close-reason", text: "done: test", kind: "submit" });
    await w.clock.settle();

    expect(since()).toContain("bd close BU-mg2.3 --reason done: test");
    expect(
      since().filter((key) => key.startsWith("bd delete") && !key.includes("--dry-run")),
    ).toEqual([]);
    expect(w.closed).toEqual([PANE_ID, CONFIRM_ID]);
    expect(w.opened.map((open) => [open.id, open.focus])).toEqual([
      [PANE_ID, true],
      [CONFIRM_ID, true],
      [PANE_ID, true],
    ]);
    expect((await pane.find({ key: "notice" }))?.text).toBe("BU-beads-ui-claude-code-aeyb closed");
  });

  test("should undo a Close instead through the guarded write back to the status it had", async ($, on) => {
    let closedYet = false;
    const { w, pane, confirm, since } = await deleting($, on, "BU-mg2.3", {
      script: (key) =>
        key === "bd list --all --brief --limit 0" && closedYet ? closedList() : undefined,
    });
    closedYet = true;
    await confirm.press({ key: "close-instead" });
    await confirm.input({ key: "close-reason", text: "done: test", kind: "submit" });
    await w.clock.settle();

    expect((await pane.find({ key: "undo-line" }))?.text).toBe(
      "BU-beads-ui-claude-code-aeyb is closed; u puts it back to in_progress",
    );
    await pane.press({ key: "undo" });
    await w.clock.settle();

    const undo = since().find((key) => key.startsWith("bd update BU-mg2.3"));
    expect(undo).toBe("bd update BU-mg2.3 --status in_progress --if-status closed");
    expect(await pane.find({ key: "undo" })).toBeUndefined();
  });

  test("should re-run the dry run before a leaf delete and write only after it holds", async ($, on) => {
    const { w, pane, confirm, since } = await deleting($, on, "BU-2zw");

    await confirm.press({ key: "delete" });
    await w.clock.settle();

    expect(since().slice(0, 3)).toEqual([
      "bd delete BU-2zw --dry-run",
      "bd delete BU-2zw --dry-run",
      "bd delete BU-2zw --force",
    ]);
    expect(w.closed).toContain(CONFIRM_ID);
    expect((await pane.find({ key: "notice" }))?.text).toBe(
      "BU-npm-audit-10-dev-only-advisories-2zw deleted",
    );
  });

  test("should delete, publish and wake in the store it previewed when the pane re-resolves its store meanwhile", async ($, on) => {
    const user = "/home/me/.config/beads-ui/beads-ui.toml";
    const program = "/opt/fleet/bin/publish-store";
    const sync = `[sync]\ncommand = ["${program}", "--repo", "{store}"]\n`;
    const { w, confirm } = await deleting($, on, "BU-2zw", {
      files: { [user]: sync },
      script: (_key, argv) => (argv[0] === program ? ok("") : undefined),
    });
    w.files.set(user, `${sync}[directory_stores]\n"beads-ui" = "/work/other"\n`);
    await w.clock.advance(10_000);
    await w.clock.settle();

    await confirm.press({ key: "delete" });
    await w.clock.settle();
    await w.clock.advance(10_000);
    await w.clock.settle();

    const at = (prefix: string) => w.cwds[w.keys().findIndex((key) => key.startsWith(prefix))];
    expect(at("bd delete BU-2zw --force")).toBe(CWD);
    expect(w.runs.filter((argv) => argv[0] === program)).toEqual([[program, "--repo", CWD]]);
    expect(w.files.has(`${STATE_DIR}/wake/${wakeFileName(CWD)}`)).toBe(true);
    expect(w.files.has(`${STATE_DIR}/wake/${wakeFileName("/work/other")}`)).toBe(false);
  });

  test("should go to the typed-id cascade path and delete nothing when the re-check finds a new dependent", async ($, on) => {
    let previews = 0;
    const { w, confirm, since } = await deleting($, on, "BU-2zw", {
      script: (key) => {
        if (key === "bd delete BU-2zw --cascade --dry-run") {
          return ok(cascadePreview.replace('"BU-mg2.3"', '"BU-2zw"'));
        }
        if (key !== "bd delete BU-2zw --dry-run") return undefined;
        previews++;
        return previews === 1
          ? undefined
          : exit(1, DEPENDENTS_STDERR.replaceAll("BU-mg2.3", "BU-2zw"));
      },
    });

    await confirm.press({ key: "delete" });
    await w.clock.settle();

    expect(forced(since())).toEqual([]);
    expect(since()).toContain("bd delete BU-2zw --cascade --dry-run");
    expect((await confirm.find({ key: "confirm-status" }))?.text).toBe(
      "a dependent was added since the preview; nothing was deleted",
    );
    expect(await confirm.find({ key: "delete" })).toBeUndefined();
    expect(await confirm.find({ key: "typed-id" })).toBeDefined();
  });
});
