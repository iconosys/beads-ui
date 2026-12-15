import { type Page, type ReadyState, readyOn } from "@sergeiwallace/frontend-test-harness";
import { budget } from "../../budget.ts";

/** The terminal evidence of one view: rendered data, its declared empty state, its error alert. */
export interface ViewEvidence {
  content: string;
  empty?: string;
  error: string;
}

/** readyOn's own default, passed explicitly so a slow host scales the whole wait (BU-obq). */
const READY_MS = 30_000;

export async function viewReady(page: Page, evidence: ViewEvidence): Promise<ReadyState> {
  return readyOn(page, {
    busy: ".app-main [aria-busy='true']",
    timeoutMs: budget(READY_MS),
    ...evidence,
  });
}
