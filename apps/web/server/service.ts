import { declaration } from "./declaration.ts";
import { BUILD_HEADER } from "./portal.ts";

export const UNIT_NAME = `${declaration.id}.service`;

/** The least a single probe request is given to answer, whatever is left of the window. */
const PROBE_REQUEST_MIN_MS = 1000;

/**
 * Polls `url` until it answers 200 or `timeoutSeconds` pass; the last failure otherwise. Each
 * request gets at least `PROBE_REQUEST_MIN_MS`: the final request of a window would otherwise get
 * only the few milliseconds left before the deadline, be cut off before the server answered, and
 * report an abort in place of the answer it was about to give.
 */
export async function probe(
  url: string,
  timeoutSeconds: number,
  intervalSeconds: number,
): Promise<{ ok: true; body: string; build: string | null } | { ok: false; last: string }> {
  const deadline = Date.now() + timeoutSeconds * 1000;
  let last = "no probe ran";
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) return { ok: false, last };
    try {
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(Math.max(left, PROBE_REQUEST_MIN_MS)),
      });
      const body = (await response.text()).trim();
      if (response.status === 200)
        return { ok: true, body, build: response.headers.get(BUILD_HEADER) };
      last = `HTTP ${response.status} ${body.slice(0, 200)}`.trim();
    } catch (error) {
      const cause = (error as { cause?: { code?: string; message?: string } }).cause;
      last = cause?.code ?? cause?.message ?? (error as Error).message;
    }
    const wait = Math.min(intervalSeconds * 1000, deadline - Date.now());
    if (wait <= 0) return { ok: false, last };
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}
