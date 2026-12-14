---
title: "Fleet steering board slices"
category: plan
tags: [plan, steering, web-app]
status: draft
source: "codex"
template_version: "plan-1.0.0"
delegation_provenance:
  version: 2
  contributors: []
stub: false
---

# Fleet steering board slices

## Founding Ask Coverage

The Tier 1 brief supplied the literal ask directly. The [design's coverage table](../designs/beads-ui-fleet-steering.md#founding-ask-coverage) records the full comparison and verification gaps.

```text
i need to see priorities and steer the fleet from like tasks and epic and goals etc views with useful visualizations and interfaces and be able to monitor progress and blockers and prompt to steer and unblock and decide.
```

<!-- doc:region name="overview" kind="replaceable" -->

## Table of Contents

- [Founding Ask Coverage](#founding-ask-coverage)
- [Table of Contents](#table-of-contents)
- [Summary for a wide audience](#summary-for-a-wide-audience)
- [Overview](#overview)
- [Options and prior art](#options-and-prior-art)
- [Decisions](#decisions)
- [Task Breakdown](#task-breakdown)
  - [Slice 1 — Ranked outcomes on Board](#slice-1--ranked-outcomes-on-board)
  - [Slice 2 — Epic progress and blockers](#slice-2--epic-progress-and-blockers)
  - [Slice 3 — Goals and linked work](#slice-3--goals-and-linked-work)
  - [Slice 4 — Contextual steering and review](#slice-4--contextual-steering-and-review)
- [Feedback Rounds](#feedback-rounds)
- [Approval Log](#approval-log)

## Summary for a wide audience

Start at Board for the fleet's priorities. Later slices connect those priorities to epic and goal progress and put prompts and decisions in context.

## Overview

Ship the read-only outcomes panel first. Follow it with scoped work joins, goal navigation and actions. Browser evidence for each slice covers its controls and its unavailable or refused state.

## Options and prior art

The design compares extending the web app, a separate dashboard and adopting a tracker. Slices follow its selected direction and reuse the responsive mobile review design for later review work. [Design options](../designs/beads-ui-fleet-steering.md#options-and-prior-art)

<!-- /doc:region name="overview" -->

<!-- doc:region name="decisions" kind="replaceable" -->

## Decisions

See [D-1 in the design](../designs/beads-ui-fleet-steering.md#d-1) for the placement and input decision.

<!-- /doc:region name="decisions" -->

<!-- doc:region name="task_breakdown" kind="replaceable" -->

## Task Breakdown

### Slice 1 — Ranked outcomes on Board

- **S1.1** When Board opens with a valid snapshot, the page shall show all five outcomes in rank order above the task columns without a feature flag. Each outcome shall show its title, owner, due date and latest reading. When a published reading is null, the page shall say “No reading”.
- **S1.2** When the operator opens an outcome's measure disclosure, the page shall show the command as text and allow the operator to collapse it. When the operator follows the Review link, the app shall open the existing Review view.
- **S1.3** If the configured file is absent, unreadable or invalid, Board shall show “Outcome data unavailable” and retain the task columns and Review link. When the source recovers or its configured path changes, the next refresh shall use the current source.
- **S1.4** If a caller is refused browser access, the outcomes route shall return the existing authentication layer's refusal without outcome rows. If a repository file names a source, the route shall ignore it.

### Slice 2 — Epic progress and blockers

- When a task or epic is linked to an outcome by a stable identifier, Board and Roadmap shall provide a path between them and display closed versus total linked tasks and their blocker count.
- If an issue is missing or outside accessible stores, the app shall show the available work with an incomplete-data indication. A link shall never expose the excluded issue's title or create a false completion count.

### Slice 3 — Goals and linked work

- When goal data is available, a Goals tab and command-palette entry shall open a navigable view of goal relationships and linked outcomes, epics and tasks. Selecting a visible link shall preserve its store and navigate to its existing detail.
- If the goal source is unavailable or a linked record is inaccessible, Goals shall show a clear unavailable or incomplete state. The existing destinations shall remain usable.

### Slice 4 — Contextual steering and review

- When an operator chooses Prompt, Unblock or Decide from a supported outcome, epic, goal or task context, the app shall resolve the target and open the existing composer or review interaction with that context. Confirmation shall use the existing action and dispatch paths and show the returned state.
- If a target has no valid owner, changes during review or is forbidden, the app shall show the reason and preserve any draft it can safely retain. The operation shall make no write to the wrong target.

<!-- /doc:region name="task_breakdown" -->

<!-- doc:region name="feedback_rounds" kind="append_only" -->

## Feedback Rounds

> **Feedback Round 1:**

<!-- /doc:region name="feedback_rounds" -->

<!-- doc:region name="approval_log" kind="append_only" -->

## Approval Log

| Date | Decision | Notes |
|---|---|---|

<!-- /doc:region name="approval_log" -->
