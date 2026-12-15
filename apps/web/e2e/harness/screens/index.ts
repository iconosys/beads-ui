import { screenRegistry } from "@sergeiwallace/frontend-test-harness";
import { DETAIL_SCREENS } from "./detail.ts";
import { MCP_APP_SCREEN } from "./mcp-app.ts";
import { VIEW_SCREENS } from "./views.ts";

export { DETAIL_READS } from "./detail.ts";
export { VIEW_READS } from "./views.ts";

const VIEW_PATHS: Readonly<Record<string, string>> = {
  "": "board",
  backlog: "backlog",
  roadmap: "roadmap",
  analytics: "analytics",
  sessions: "sessions",
  review: "review",
  sprints: "sprints",
  queue: "queue",
};

export const screens = screenRegistry(
  [...VIEW_SCREENS, ...DETAIL_SCREENS, MCP_APP_SCREEN],
  (path, url) => {
    if (url.href === "about:blank") return "mcp-app";
    const rest = path.replace(/^\//, "");
    if (rest.startsWith("issues/")) return "issue-detail";
    if (rest === "held") return "held";
    return VIEW_PATHS[rest];
  },
  { basePath: (url) => (url.pathname.startsWith("/beads/") ? "/beads/" : "/") },
);
