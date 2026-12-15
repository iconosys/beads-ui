import type { Allowlist } from "./allowlist.ts";
import { memberBasePath } from "./declaration.ts";
import type { FeedStatus } from "./heads-feed.ts";
import type { RegistryReading } from "./registry.ts";

/** The member's health route, answered on the upstream, unprefixed, without a session. */
export const HEALTH_PATH = "/healthz";
export const BUILD_HEADER = "x-beads-ui-build";

/**
 * The path the server routes: a request under the base path (`/beads/x` for `/beads/`) has it
 * removed, and any other request is routed as it came, since `tailscale serve` strips the mount
 * path before proxying (app-portal's architecture, § Re-measured, item 3).
 */
export function mountedPath(pathname: string, basePath: string): string {
  if (basePath === "/") return pathname;
  if (pathname === basePath.slice(0, -1)) return "/";
  return pathname.startsWith(basePath) ? pathname.slice(basePath.length - 1) : pathname;
}

/** The app shell with its base path, so every relative asset and API URL resolves under it. */
export function shellHtml(html: string, basePath: string): string {
  const escaped = basePath.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const mounted =
    basePath === memberBasePath
      ? html
      : html.replace(/(href|src)="([^"]+)"/g, (attribute, name, path: string) =>
          path.startsWith(memberBasePath)
            ? `${name}="${escaped}${path.slice(memberBasePath.length)}"`
            : attribute,
        );
  return mounted.replace(/<head(\s[^>]*)?>/i, (head) => `${head}<base href="${escaped}" />`);
}

export interface HealthInputs {
  allowlist: Allowlist;
  stores: RegistryReading;
  feed: FeedStatus | undefined;
}

/**
 * Whether the member is healthy: its allowlist reads, at least one store is open, and the change
 * feed's last poll read every head. The answer says only that, never a store or a count.
 */
export function healthy(inputs: HealthInputs): boolean {
  return inputs.allowlist.ok && inputs.stores.open.length > 0 && inputs.feed?.stale === undefined;
}
