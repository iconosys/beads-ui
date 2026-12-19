---
title: "Beads UI fleet steering board"
category: design
tags: [design, steering, outcomes, web-app]
status: draft
source: "codex"
template_version: "design-1.0.0"
delegation_provenance:
  version: 2
  contributors: []
stub: false
---

# Beads UI fleet steering board

## Founding Ask Coverage

`founding_ask_ref` is unavailable because this Tier 1 brief supplied the exact ask directly. This coverage index is non-authoritative.

```text
i need to see priorities and steer the fleet from like tasks and epic and goals etc views with useful visualizations and interfaces and be able to monitor progress and blockers and prompt to steer and unblock and decide.
```

| Requirement | Coverage and disposition |
|---|---|
| See priorities and use task, epic and goal views | Slice 1 adds five ranked outcomes to Board. Slice 2 links outcomes to tasks and epics. Slice 3 adds Goals. The web view registry at the measured base lists Board, Roadmap and Review, but carries no Goals route. |
| Useful visualizations and progress monitoring | Slice 1 shows rank, due date and the latest reconciled reading. Slice 2 adds epic completion and blocker counts. Slice 3 adds goal alignment. The assumed snapshot supplies one reading and no history, so trend views depend on a future history contract. |
| Monitor blockers, prompt to steer, unblock and decide | Slice 1 links to Review and leaves existing task prompting available in issue detail. Slice 2 brings blockers into epic context. Slices 3–4 carry outcome and goal context and reuse the existing write paths. |
| Keep terminal and session interaction in existing tools | All slices operate on outcomes and work items through the web app. Session identifiers appear as owners and action targets. |

**Created:** 2026-12-14

<!-- doc:region name="overview" kind="replaceable" -->

## Table of Contents

- [Founding Ask Coverage](#founding-ask-coverage)
- [Table of Contents](#table-of-contents)
- [Executive Summary](#executive-summary)
- [Summary for a wide audience](#summary-for-a-wide-audience)
- [Problem Statement](#problem-statement)
- [Options and prior art](#options-and-prior-art)
- [Design Overview](#design-overview)
- [Architecture](#architecture)
- [Data Model](#data-model)
- [Integration](#integration)
  - [Modular sub-system fit](#modular-sub-system-fit)
- [Implementation Phases](#implementation-phases)
- [Implementation Audit](#implementation-audit)
- [Risks and Mitigations](#risks-and-mitigations)
- [Design Decisions](#design-decisions)
  - [Decision Summary](#decision-summary)
  - [Decision Details](#decision-details)
  - [D-1: Placement and snapshot boundary](#d-1)
- [Open Questions](#open-questions)
- [Feedback Rounds](#feedback-rounds)
- [Approval Log](#approval-log)

## Executive Summary

Needs the owner before implementation: none.

Read first after it is live: [D-1](#d-1) and the [slice plan](../plans/beads-ui-fleet-steering-slices.md).

The Board shows the fleet's five ranked outcomes above its task columns. Each outcome shows its owner, due date and latest reading, with the measure command available on demand. Roadmap and Goals will connect this ranking to the work that advances it. Review and the task prompt composer provide the action paths.

## Summary for a wide audience

Open Board to see fleet priorities and their latest readings. Open Review to find blockers and decisions. A missing outcomes snapshot leaves the task board available.

## Problem Statement

Tasks, epics and review items have separate views. The operator needs to see the priority each advances and act on the work waiting for a decision or unblock.

## Options and prior art

| Option | Fit |
|---|---|
| Extend the existing MIT-licensed Board, Roadmap, Review and palette | Shares navigation, task scope and the existing action workflows. |
| Use a dedicated dashboard alongside the app | An independent layout could show more context at once. It would need to integrate Beads links and the authenticated write paths and add a destination to monitor. |
| Adopt a hosted tracker dashboard | Task and goal visualizations are available in commercial trackers. Replicating Beads state and integrating fleet dispatch would add a second place to manage work. |

The repository's task-manager research covers tracker and dashboard patterns. The mobile review design provides the local precedent for ranked scanning, progressive disclosure and tenant-scoped review data. [Task-manager research](../research/beads-ui-task-manager-landscape.md) · [Mobile review feed](beads-ui-mobile-review-feed-design.md)

## Design Overview

Board uses five ranked cards with the latest reading and ownership in view. Each card expands to show its measure command as text. The link to Review works when the snapshot is unavailable. Slice 1 changes the web Board only. The full plan extends existing task, epic and review surfaces and adds Goals when the goal data is available.

## Architecture

```mermaid
flowchart LR
  Config["User settings and reconciler snapshot"] --> Source["Call-time outcomes adapter"]
  Source --> Read["Browser-authenticated outcomes route"]
  Read --> Board["Board priorities"]
  Board --> Review["Existing Review"]
  Board -. "Later slices" .-> Work["Roadmap and Goals"]
  Review --> Dispatch["Existing answer, unblock and dispatch"]
  Work -. "Later slices" .-> Dispatch
```

## Data Model

The source consists of ranked TOML definitions and the reconciler's append-only JSON Lines journal. IDs are unique and ranks cover 1–5. Text is operator-visible and must be suitable for display. Absolute dates use `YYYY-MM-DD`. Each reading includes its host, measurement, target, timestamp and result; the board only joins entries for the configured host and the current measurement and target.

| Key | Type | Meaning |
|---|---|---|
| `id` | Nonempty string | Stable outcome identity |
| `rank` | Integer 1–5 | Fleet priority |
| `title` | Nonempty string | Outcome title |
| `owner` | Nonempty string | Owning session |
| `due_date` | Date string | Due date |
| `measure_command` | Nonempty string | Displayable command supplied by the source |
| `last_reading` | Nonempty string, finite number or null | Latest published value, or awaiting measurement |
| `history` | Array | Up to ten timestamped readings, each with a value and nullable target result |
| `latest_reading` | Reading or null | Latest applicable local reading when one exists; otherwise the latest non-future unverified reading |
| `signals` | Ready or unavailable | Up to ten local reports, limited to reason, subject, owner and age at the time of the report |
| `config_fingerprint` | SHA-256 hex string | Fingerprint of the exact local TOML bytes read by the board; this is not a fleet revision or approval receipt |
| `checked_at` | UTC timestamp | Board-host time at which slot freshness was checked; the view refreshes periodically |

## Integration

Set `[steering] outcomes_config`, `outcomes_readings`, and `outcomes_host` in the user's `beads-ui.toml` to the producer's ranked TOML file, readings journal and local host identifier. Relative paths resolve beside that configuration. Select data appropriate for the browser audience of that deployment. Repository settings and browser input cannot select either file. Calls to `GET /api/outcomes` return ranked outcomes and recent local readings or an unavailable state without paths or parser details. The board identifies the selected host and explicitly says fleet-wide coverage is unavailable. It displays the local configuration fingerprint and reports owner and due-date approval as unavailable until a structured approval source exists. A reading with a missing or different configuration fingerprint remains visible as history but is marked configuration-unverified and cannot report a met result. Matching fingerprints identify local file contents, not fleet deployment or approval. The web client uses the current polling and refresh cycle and displays the measurement identifier without executing it.

The adapter checks that a reading's timestamp falls within its keyed 15-minute UTC slot and is not in the future. Late, malformed, future or unkeyed records cannot assert a target result. It prefers the latest applicable reading over an invalid later record and labels a displayed reading outside the current slot. Future-dated records remain history and do not replace the displayed latest reading. These checks use the board host's clock and do not authenticate the producer.

Set `[steering] outcomes_signals` to the reconciler's local board-signals JSON Lines journal to show its recent reports. This file is operator-selected and its records must be suitable for the deployment's browser audience. The adapter exposes only bounded report fields and labels them as history: the journal does not establish when a report was observed or whether it is resolved. A missing, unreadable, malformed or incomplete journal produces an unavailable state; the board retries every 60 seconds while open and on refresh. This local view does not establish fleet-wide coverage or replace the durable status projection.

### Modular sub-system fit

The web server owns file access. The adapter exposes one `OutcomeSource.read()` interface and uses the existing host configuration reader. The UI reuses the web route table and view loader. The reconciler owns publishing and measurement. Later slices use the store registry and the mobile review feed's tenant guard for joined data and the existing action paths for writes. [Goals design](beads-goals-system-design.md) · [Review and composer ADR](../adr/0010-review-and-composer-interaction.md)

## Implementation Phases

The [slice plan](../plans/beads-ui-fleet-steering-slices.md) defines four slices and their acceptance criteria. Slice 1 is enabled on Board without a feature flag.

## Implementation Audit

The HTTP regression covers the host file boundary, authentication, ordering, invalid snapshots and recovery. Chromium drove the built app using the real outcomes route and synthetic task and Review reads. It opened and closed all five measures, followed Review on desktop and mobile, used Refresh to surface an invalid snapshot, and observed polling pick up the repaired snapshot. [Desktop and mobile screenshots](evidence/fleet-steering/)

Independent screenshot review and verification against the live reconciler's output remain pending.

## Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Snapshot absent, incomplete or briefly unreadable | Show the unavailable state and retry on the next refresh. Board and Review load independently. |
| Producer changes storage format | Keep schema and file handling behind the adapter. The current TOML reader in shared core cannot parse arrays of tables. |
| Fleet-wide data crosses deployment boundaries | The host operator selects the file. Future store and review joins apply existing tenant restrictions before returning results. |
| An outcome reading looks like completion | Display the published value verbatim under Latest reading, including a distinct No reading state. Show task completion only from issue status in slice 2. |

<!-- /doc:region name="overview" -->

<!-- doc:region name="decisions" kind="replaceable" -->

## Design Decisions

### Decision Summary

| # | Decision | Options Considered | Recommended (AI) | Chosen | Diverged? | Rationale | Status |
|---|---|---|---|---|---|---|---|
| D-1 | Placement and snapshot boundary | (a) Board with web adapter, (b) dedicated dashboard | (a) | | | A reversible web addition with a deployment-owned input and separate failure state | Resolved for slice 1 |

### Decision Details

<a id="d-1"></a>

#### D-1: Placement and snapshot boundary

<!-- format-decision:begin id="D-1" task="none" -->

Board is the existing task entry point. The operator needs fleet priorities visible there as well as in the later epic and goal workflows.

##### (a) Extend Board with a web adapter

**Pros**

- The task workflow and authentication remain available on the same page.
- Source format changes are confined to the adapter.

**Cons**

- Cards occupy space above the task columns.
- All authenticated browser users of the deployment can see the configured outcomes.

##### (b) Add a dedicated dashboard

**Pros**

- Dense cross-view summaries can fill the whole page.

**Cons**

- Operators need to move between two entry points to work from task cards.

##### Recommendation

Use (a). The placement is reversible and confined to Board. Compact cards and a one-line fallback limit vertical space. Configure only a display-safe file intended for this deployment's browser audience. Confidence is high for placement and provisional for the input schema.

<!-- format-decision:end -->

<!-- /doc:region name="decisions" -->

## Open Questions

The producer's exact serialization remains to be verified against a real published snapshot. The design establishes the consumer contract for this slice.

<!-- doc:region name="feedback_rounds" kind="append_only" -->

## Feedback Rounds

> **Feedback Round 1:**

<!-- /doc:region name="feedback_rounds" -->

<!-- doc:region name="approval_log" kind="append_only" -->

## Approval Log

| Date | Decision | Actor | Notes |
|---|---|---|---|

<!-- /doc:region name="approval_log" -->
