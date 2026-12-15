---
title: "Beads UI mobile review feed: ranked feed, decision cards, feedback and the client-store boundary"
category: design
tags: [design, beads-ui, web-app, mobile, pwa, review-queue, ranking, privacy]
status: draft
source: "claude-opus-5-5-2026-12-12"
template_version: "design-1.0.0"
delegation_provenance:
  version: 2
  contributors: []
task: BU-0u5
stub: false
---
<!-- Full structure: see TEMPLATE.md in this directory -->

# Beads UI mobile review feed — Design Document

## Founding Ask Coverage

`canonical_root_json`: UNVERIFIED. `founding_ask_ref_sha256`: UNVERIFIED. The founding ask (2026-12-11) is kept verbatim in the owner's private repository and tracker, which this public repository does not reference. This doc quotes only the clauses that name nothing private. The coverage index below is non-authoritative; the private record governs.

| Founding-ask clause (quoted where it names nothing private) | Coverage |
|---|---|
| "i also want to build my beads-ui ios app for ai fleet management and reviewing everything and all the decisions and blockers", and later "ideally i want to be able to view everything from a single ios web app" | [Phone delivery](#phone-delivery), [D-1](#d-1), [Phase F4](#phase-f4-phone-feed-and-review-surfaces) and [Phase F6](#phase-f6-parity-install-and-goals-entry) |
| "like a infinite scroll feed recommendation algorithm that i can also tune and do like config settings etc to prioritize differently or filter etc by priority and various metrics (all the various beads fields and metadata etc)" | [The feed](#the-feed), [Ranking](#ranking), [Filters, profiles and burying](#filters-profiles-and-burying), [D-2](#d-2), [Phase F1](#phase-f1-ranking-and-filters-in-core) and [Phase F3](#phase-f3-feed-api) |
| "good review surfaces that structure all the /format-decision formatted decisions and blockers with clean ui that has like progressive disclosure and allows me to review and expand / collapse or click to open side bar or whatever appropriate ui / ux elements" | [Review cards](#review-cards), [Wireframe proposal for approval](#wireframe-proposal-for-approval), [D-3](#d-3), [Phase F0](#phase-f0-wireframe-round) and [Phase F4](#phase-f4-phone-feed-and-review-surfaces) |
| "provide feedback etc, including feedback on the /decision-framework and /format-decision systems themselves and whatnot. and also provide feedback on the app itself" | [Feedback capture](#feedback-capture), [D-4](#d-4) and [Phase F5](#phase-f5-feedback-capture) |
| Client stores "shouldn't appear in the ios app and should only be available on the deployed beads-ui app from those client machines" | [The client-store boundary](#the-client-store-boundary), [D-5](#d-5) and [Phase F2](#phase-f2-tenant-guard) |
| "it should show my goals and good ui/ux for how those are structured and related to each other and network graph dependencies for how they are connected to beads tasks and help surface to me the stuff i need to focus on" | The goal graph is Phase G3 of the [goals system design](beads-goals-system-design.md); this doc adds goal alignment as a ranking feature ([Ranking](#ranking)) and a goal entry on every card ([Phase F6](#phase-f6-parity-install-and-goals-entry)) |
| "hiding the rest or burying it for later until it's a priority and the other stuff is finished / unblocked / reviewed" | Focus limit and conditional burying in [Filters, profiles and burying](#filters-profiles-and-burying), [D-2](#d-2) |
| "eventually android web app" for an e-ink tablet, and "maybe eventually a macos native or electron app" | [D-1](#d-1): one web build serves all three; an e-ink display mode is in [Phase F4](#phase-f4-phone-feed-and-review-surfaces) |
| "they should update the beads-ui web app as well and claude code mode as appropriate" | Ranking lives in the shared core, so the mod and the web app order the same way ([Phase F6](#phase-f6-parity-install-and-goals-entry)) |
| "all this syncs with a remote database that can be optionally hosted on on the cloud ... or user hosted on their own computer", and "migrating off the held doc review system to an official database" | Owned by the held-review database migration, tracked privately. This doc reads review items through one source seam ([Feed item and card](#feed-item-and-card)), so the feed works before and after that migration. First deployment: the owner's always-on desktop, host-1 |
| One console with sub-apps for fleet, machines and monitoring | Owned by the app-portal console work, tracked privately. The feed is one member app behind the portal ([Phone delivery](#phone-delivery)) |
| Refining the decision framework and decision format themselves | Owned by separate private work; [D-4](#d-4) routes the owner's feedback to it |

**Status:** DRAFT

**Created:** 2026-12-12

**Task:** BU-0u5 (parent epic BU-mg2.8)

<!-- doc:region name="overview" kind="replaceable" -->

## Table of Contents

- [Founding Ask Coverage](#founding-ask-coverage)
- [Table of Contents](#table-of-contents)
- [Executive Summary](#executive-summary)
- [Summary for a wide audience](#summary-for-a-wide-audience)
- [Problem Statement](#problem-statement)
- [Options and prior art](#options-and-prior-art)
  - [Delivery to the phone](#delivery-to-the-phone)
  - [Ranking, paging and long lists](#ranking-paging-and-long-lists)
- [Design Overview](#design-overview)
- [Architecture](#architecture)
  - [Scope and ownership](#scope-and-ownership)
  - [The feed](#the-feed)
  - [Ranking](#ranking)
  - [Filters, profiles and burying](#filters-profiles-and-burying)
  - [Review cards](#review-cards)
  - [Wireframe proposal for approval](#wireframe-proposal-for-approval)
  - [Feedback capture](#feedback-capture)
  - [The client-store boundary](#the-client-store-boundary)
  - [Phone delivery](#phone-delivery)
- [Data Model](#data-model)
  - [Feed item and card](#feed-item-and-card)
  - [Configuration](#configuration)
  - [Feed state file](#feed-state-file)
  - [Feed API](#feed-api)
- [Integration](#integration)
  - [Modular sub-system fit](#modular-sub-system-fit)
- [Implementation Phases](#implementation-phases)
  - [Build order](#build-order)
  - [Phase F0: Wireframe round](#phase-f0-wireframe-round)
  - [Phase F1: Ranking and filters in core](#phase-f1-ranking-and-filters-in-core)
  - [Phase F2: Tenant guard](#phase-f2-tenant-guard)
  - [Phase F3: Feed API](#phase-f3-feed-api)
  - [Phase F4: Phone feed and review surfaces](#phase-f4-phone-feed-and-review-surfaces)
  - [Phase F5: Feedback capture](#phase-f5-feedback-capture)
  - [Phase F6: Parity, install and goals entry](#phase-f6-parity-install-and-goals-entry)
  - [New tasks the phases need](#new-tasks-the-phases-need)
- [Implementation Audit](#implementation-audit)
- [Risks and Mitigations](#risks-and-mitigations)
- [Design Decisions](#design-decisions)
  - [Decision Summary](#decision-summary)
  - [Decision Details](#decision-details)
  - [D-1: iOS delivery](#d-1)
  - [D-2: Feed ranking and where its tuning lives](#d-2)
  - [D-3: The review card and its disclosure](#d-3)
  - [D-4: Feedback capture and routing](#d-4)
  - [D-5: The client-store boundary on a personal deployment](#d-5)
- [Open Questions](#open-questions)
- [Feedback Rounds](#feedback-rounds)
- [Approval Log](#approval-log)

## Executive Summary

This design puts the beads-ui review work on the owner's phone as one ranked, endlessly scrolling feed of the things that need them: held decisions, blockers, open questions, goal check-ins and the tasks that matter most. The phone app is the existing web app installed to the home screen, served from the owner's own always-on desktop through app-portal, so the same build later serves an Android e-ink tablet and a desktop shell. Each item's place in the feed comes from a score over its Beads fields (priority, value over effort, whether it waits on the owner, how much it unblocks, age and goal alignment). The owner tunes the weights, saves filters over any Beads field or metadata key, and buries items until a condition makes them matter again. A decision opens into a structured card with every part shown and individually collapsible, and every card takes feedback that is filed as a Beads issue in the store that owns the thing being criticised. A client's stores never reach the personal deployment: the existing per-host allowlist is kept and a second, independent tenant check backs it up. Review-surface UI code waits for the owner to approve a wireframe; the ranking core, the tenant guard and the data contracts can be built now.

## Summary for a wide audience

beads-ui gains a phone-friendly feed that lists what needs a person's attention, most important first, and lets them answer decisions and unblock work from the phone. Anyone running beads-ui gets the same feed in the browser; installing it to a phone's home screen needs no app store. The ranking is a plain formula with settings, shown on every card, so nothing is hidden behind a model. Nothing changes for existing users until the feed ships; the Review view keeps working as it does.

## Problem Statement

The owner's review load is large: on 2026-12-01 the Review read returned 236 held items and 1,937 tasks in one 1,146,409-byte response, and a warm request took 9.2 to 12.0 seconds on 2026-11-30 (both measured on host-1 and recorded in the owner's private tracker; this doc did not re-measure them). A list sorted only by priority, impact and age, delivered in one block, cannot be read from a phone and does not separate the five things that block the most work from the two hundred that can wait. The owner asked for a phone app that ranks everything by settings they can tune, shows each decision in a structured, collapsible form, takes feedback on the app and on the decision process, and keeps a client's data off the personal app entirely.

## Options and prior art

No separate research doc was run for this design; the comparison below was gathered on 2026-12-12 from the vendors' own pages, cited inline. The repository's own prior art carries most of the weight: the Review queue reducer and its priority, impact and age sort (`plugins/beads-ui/core/src/review-queue.ts`), the decision-options model (`plugins/beads-ui/core/src/decision-options.ts`), the goals design's alignment score ([D-7 of the goals design](beads-goals-system-design.md#d-7)), the per-host allowlist (`apps/web/server/allowlist.ts`, [D-18 of the web app design](beads-ui-web-app-design.md#d-18)) and the web app's manifest (`apps/web/client/public/manifest.webmanifest`, standalone display, no service worker of its own).

### Delivery to the phone

| Candidate | What it is | Licence and cost | Fit | What would need building |
|---|---|---|---|---|
| Installable web app (PWA) through app-portal | The current React build, added to the home screen and opened in standalone mode. iOS and iPadOS 16.4 added Web Push for home-screen web apps, which needs a manifest with standalone display and a service worker ([WebKit, 2023-02-16](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)). iOS has no install prompt and keeps each installed copy's storage separate ([web.dev, Installation](https://web.dev/learn/pwa/installation)) | Free | Highest: one build for phone, e-ink tablet and desktop; the manifest already ships; the portal already owns the one service worker ([web access procedure](../procedures/web-access.md)) | A phone layout, a WebKit test project, install instructions. Adopted ([D-1](#d-1)) |
| Capacitor | A native runtime that wraps a web app for iOS and Android, with native APIs through plugins ([Capacitor docs](https://capacitorjs.com/docs), v9 at the time of reading); MIT, about 17.3k GitHub stars ([repository](https://github.com/ionic-team/capacitor)) | Free; the Apple Developer Program is needed for TestFlight or App Store builds | Good: wraps the same build with no UI rewrite | An Xcode project, signing, a store or TestFlight lane, and a review risk: App Review guideline 4.2 asks an app to be more than "a repackaged website" ([App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)). Kept as the next step if a PWA gap is measured |
| Tauri 2 | Desktop and mobile apps on the system web view; MIT or Apache-2.0, about 113.6k stars, iOS and Android in its platform table ([repository](https://github.com/tauri-apps/tauri), [docs](https://v2.tauri.app/start/)) | Free | Good for a later desktop shell; mobile adds a Rust toolchain to a Node monorepo | Same store lane as Capacitor plus Rust. Not chosen for mobile |
| Expo with DOM components | React Native apps that can host web React components in a web view through a `'use dom'` directive; limits include no children, serialisable props only and slower start than Hermes bytecode ([Expo DOM components](https://docs.expo.dev/guides/dom-components/)) | Free; paid build service optional | Partial: a native shell with the web UI inside, two UI stacks to keep | A React Native app. Not chosen |
| Native SwiftUI | An iOS app over the server's JSON API | Free tooling; Apple Developer Program for distribution | Low: reuses no UI code, iOS only, and the beads-ui design already keeps mobile toolchains out of the Node monorepo ([D-1 of the beads-ui design](beads-ui-design.md)) | A second UI written from scratch. Not chosen |
| Electron | Desktop apps that embed Chromium and Node.js for Windows, macOS and Linux ([Electron docs](https://www.electronjs.org/docs/latest/)) | Free | Desktop only, so it answers the later desktop ask, not iOS | Recorded for the macOS and Windows epics (BU-mg2.10, BU-mg2.12) |
| The MCP App inside the Claude mobile app | beads-ui's MCP App already reaches the Claude mobile app through its web view once the connector is added ([beads-ui design](beads-ui-design.md)) | Free with the Claude plan | A companion inside conversations, not a standalone review app | Nothing new; the feed's API is reusable there later |

### Ranking, paging and long lists

| Candidate | What it does | Fit |
|---|---|---|
| The repository's Review sort and the goals alignment score | Priority, then impact, then age; alignment multiplies the value-over-effort composite where goals exist | Extended: the feed's score generalises the sort into tunable weights and keeps the approved alignment term ([D-2](#d-2)) |
| A learned ranker (learning-to-rank libraries) | Fits weights to logged clicks or answers | Not chosen: there is no training log yet, and the owner asked to tune the ranking himself, which a learned model hides |
| Keyset ("seek") pagination | Pages by the last row's sort key instead of an offset, which "solves the problem of drifting results" when rows arrive between fetches ([Use The Index, Luke](https://use-the-index-luke.com/no-offset)) | Adopted for the feed cursor |
| TanStack Query `useInfiniteQuery` | Loads the next page through `getNextPageParam` and `fetchNextPage`, and caps held pages with `maxPages` ([TanStack Query](https://tanstack.com/query/latest/docs/framework/react/guides/infinite-queries)) | Adopted in the client if the Phase F4 spike shows the hand-written loader in `apps/web/client/api.ts` cannot cap memory; otherwise the existing loader gains a cursor |
| TanStack Virtual | Headless list virtualisation for React and other frameworks ([TanStack Virtual](https://tanstack.com/virtual/latest/docs/introduction)) | Adopted only if a 500-card scroll on the phone drops frames in the Phase F4 spike; a capped page window may be enough |
| Building it ourselves | A scoring function over existing models, a filter parser and a cursor | The scoring and filters are small and must match the shared core's models, so they are built in core |

## Design Overview

**Status:** partly filled; F1 and F2 are built, later phases fill the rest.

Phase F1 lives in the shared core as two pure modules. `plugins/beads-ui/core/src/feed.ts` scores a `FeedCandidate` (the Review queue's own `ReviewQueueEntry` plus the card kind, the store, whether it waits on the owner, its alignment and its unblocks count), builds the reason line, validates profiles, applies bury rules and the focus limit, and orders by rank with `compareQueueEntries` as the tie-break, so the zero-weight profile is the Review order by construction rather than by a copy of it. `rankFeed` is the one entry point: filter, bury, score, sort, fold. `plugins/beads-ui/core/src/feed-filter.ts` holds the widened grammar; the metadata keys a filter may name, and their types, are read from the candidates themselves (`feedFilterSchema`), which is how "the fields the open stores actually carry" is decided.

Choices the ACs left open, made in F1:

- The composite `C_i` is `metadata.value / metadata.effort` on the curation scale (read by `curationOf`); either one absent makes the value feature missing.
- Alignment `A_i` is an input to the score. The goals system computes it; until it ships every candidate scores with `A_i = 0`.
- The reason is the up-to-three largest non-zero weighted terms, largest first, followed by one `missing <feature>` mark per missing feature.
- `due` with no due date scores 0 and is not marked missing, since most tasks carry none; `owner` and `kind` are never missing.
- In the filter, a date field takes only `<`, `<=`, `>`, `>=`, against an ISO date or a relative span (`7d`, `12h`, `2w`); `updated:<7d` reads "updated less than 7 days ago".
- A bury rule's target store is carried on the bury entry (`store`), and `until_closed` names a store and an issue id, so the tenant guard can check both without parsing keys.

Phase F2 extends `apps/web/server/allowlist.ts`. `readTenant` reads `[hosts] tenant` and `[hosts] other_tenant_remotes` at call time; a missing or malformed declaration is a reason, never a default. `feedAccess` takes the registry's open stores (the D-18 allowlist, unchanged) and drops every store whose `origin` remote matches an other-tenant pattern, counting it on the health line without naming it; with no readable declaration it opens no store for the feed. `feedReviewItems` drops review items with no repository, or from a store the feed may not read, and counts each kind. `refuseFeedRef` checks a feedback target, a saved filter's `store:` terms and a bury rule's stores, and names the rule that refused it (`tenant guard` or `allowlist`) without naming the store. In the core, `unblocksCount` answers `no-data` for an item with a blocks edge to an issue the graph was not given, which is how an edge into an unreadable store shows.

The guard covers the paths the feed adds and nothing else: the Board, Review and every existing route still read through the allowlist alone, so a deployment that has not declared a tenant keeps working as before. F3's routes must take their stores from `feedAccess` and pass every stored setting through `refuseFeedRef`. Whether the existing routes should also pass the tenant guard is left for the owner, since it would close every store on a deployment that has not yet declared a tenant.

## Architecture

### Scope and ownership

This doc covers the feed, its ranking and filters, the review cards, feedback capture, the client-store boundary and how the feed reaches the phone. It does not design the held-review database migration, the app-portal console, or changes to the decision framework and decision format; each is tracked privately by another session, and this design reads from or routes to them through named seams. The Review view, composer and dispatch of the [web app design](beads-ui-web-app-design.md) stay as they are: the feed is a second way into the same review items, and answering from a card uses the same answer and dispatch paths (D-3 and D-6 of that design, and [ADR 0010](../adr/0010-review-and-composer-interaction.md)).

```mermaid
flowchart LR
  P["Phone, home-screen web app"] -->|"tailnet, app-portal /beads"| S["beads-ui web server on host-1"]
  S -->|"allowlisted reads"| B["Beads stores"]
  S -->|"review items"| R["Review source: held store today, review database later"]
  S -->|"score, filter, page"| C["Shared core: feed ranking"]
  S -->|"profiles, bury rules"| F["Feed state file"]
  S -->|"feedback as Beads issues"| T["Configured feedback stores"]
  M["Claude Code mod"] -->|"same core ranking"| C
```

The tenant guard ([D-5](#d-5)) sits in front of the stores, the review source and the feedback stores.

### The feed

The feed is one list of cards drawn from every allowed store and the review source. Each card has a kind:

| Kind | Source | Why it reaches the owner |
|---|---|---|
| `decision` | A held decision, or a decision block on a Beads issue | It waits on the owner's choice |
| `blocker` | A held blocker, or a blocked issue whose recorded wait names the owner | The owner can unblock it |
| `question` | A held open question | It waits on the owner's answer |
| `goal-check` | A goal whose check-in is due, or an agent-proposed goal link awaiting review ([goals design](beads-goals-system-design.md)) | Goal health and link review need the owner |
| `task` | An open, unblocked issue in an allowed store | The owner's own work, or work worth watching |

The feed loads one small page, then the next page when the reader nears the end, with no next-page control. When the stores change while the owner reads, the cards already on screen stay where they are, and a pill at the top says how many new items now rank above them; tapping it reloads from the top. Answered items leave the feed and move to a Reviewed list showing the chosen option, the feedback, the time and the dispatch state, where an item can be reopened.

### Ranking

Every card gets a score from features in the range 0 to 1, each with a weight the owner sets. A feature whose input is missing counts 0 and puts a "missing" mark on the card's explanation, so an unscored item is visible rather than silently sunk.

```text
rank(i) = sum over features k of  w_k * f_k(i)

f_priority(i)  = (4 - priority) / 4                       P0 = 1, P4 = 0
f_value(i)     = min(1, ln(1 + V_i) / ln(1 + value_cap))
                 V_i = C_i * (1 + beta * A_i)             goals design D-7; A_i = 0 without goals
                 C_i = value-over-effort composite from the issue's curation metadata,
                       or metadata[value_key] when the deployment names a precomputed score
f_owner(i)     = 1 when the item waits on the owner, else 0
f_unblocks(i)  = min(1, log2(1 + n_i) / log2(1 + unblocks_cap))
                 n_i = open items reachable over blocks edges within blocks_depth
f_age(i)       = min(1, days_waiting_i / age_cap_days)    days since it started waiting on the owner
f_due(i)       = 1 when overdue, rising linearly over due_window_days before the due date
f_kind(i)      = kind_weights[kind]
```

The composite `C_i` is the value-over-effort score in the form the repository's curation metadata already uses (`metadata.value` and `metadata.effort` on the scale `1, 2, 3, 5, 8, 13, 20`, read by `curationOf` in `review-queue.ts`). Its exact form, and the optional extra inputs, are configuration, so a deployment that already computes a score elsewhere names that metadata key instead. Alignment `A_i` is the goals design's noisy-OR, unchanged, so the feed honours the approved ruling that beads-ui views order by the alignment-scaled score where goals exist ([D-8 of the goals design](beads-goals-system-design.md#d-8)).

Each card shows its two or three largest weighted terms as a one-line reason, such as "P0 · unblocks 6 · waiting 9 d". Ties break by the existing Review order (priority, impact, age, id), so a profile with every weight at zero reproduces today's Review order exactly. A profile can also skip scoring and sort by any field list instead (`mode = "sort"`), which keeps the plain sorts the Review view already offers.

The ranking is deterministic. This design adds no agent loop and no learned model: the owner's own tuning is the feedback path. Calibration is a recorded measurement, not a gate: Phase F4's live check records, for one snapshot, how many of the default profile's top 20 the owner would also put in their top 20, and the weights are adjusted in config from that.

### Filters, profiles and burying

A filter is a list of `key:value` terms joined by AND, the grammar the core filter already uses, widened from five keys to every Beads issue field and every metadata key:

| Form | Meaning |
|---|---|
| `priority:<=1` | Comparison on a numeric or date field: `:`, `:!`, `:<`, `:<=`, `:>`, `:>=` |
| `status:open,blocked` | Any of several values |
| `label:review` / `label:!wontfix` | Label present or absent |
| `metadata.value:>=8` | Any metadata key, by dotted path |
| `has:metadata.effort` / `no:assignee` | Field present or absent |
| `store:<repo>` | One allowed store |
| `kind:decision` | Feed card kind |
| `goal:<id>` | Serves this goal (direct or through parent-child) |
| `waits:owner` | Waits on the owner |
| `updated:<7d` | Relative dates |

The server validates terms against the fields the open stores actually carry. An unknown key, a malformed term or a value of the wrong type is refused with the accepted keys, as `parseFilter` refuses today; nothing is silently ignored.

A profile is a named set of weights, kind weights, a filter, a sort mode and a focus limit. The focus limit shows the top N cards and folds everything below into one "N more, buried by focus" row the owner can open. Profiles ship with three defaults (Focus, All review, My tasks), and the owner edits, copies and switches them from a settings screen on the phone.

Burying hides one card until a condition holds, then returns it to the feed with a "resurfaced" mark:

| Rule | Returns the card when |
|---|---|
| `until_date` | The date passes |
| `until_priority` | The item's priority rises to at least the given level |
| `until_closed` | A named issue closes, such as the blocker this one waits behind |
| `until_reviewed` | A named decision is answered |
| `forever` | Never; the card is listed under Buried in settings |

Burying changes only the owner's feed. It writes nothing to the issue, so agents' ready queues are unaffected.

### Review cards

A card has three levels of disclosure.

1. In the feed, a compact row: kind, title, store, priority, the reason line, and for a decision the recommended option's label and an approve control.
2. Opened, the full card: for a decision, the question, its context, every option with its pros and cons, and the recommendation with its reasoning, all shown by default. Each part has its own expand and collapse control, there are expand-all and collapse-all controls, and a short section outline jumps between parts. A blocker shows what it waits on, why, what unblocks it and the unblock form; a question shows the question and its context.
3. Full context: the item's whole rendered body with collapsible sections, plus the issue's own fields, links and comments.

On a phone the opened card is a full-screen sheet with a back gesture; at 1024 px and wider it is a side panel beside the feed, so the owner can move down the feed with the keyboard while the panel follows. Answering follows ADR 0010: pick an option by tap or number key, optionally add feedback on that option, or write general feedback when no option fits; a single answer has a five-second undo and a bulk approve of recommendations asks for confirmation. A decision whose structured block cannot be parsed shows the sanitised Markdown and a typed answer, never a partial option card.

The card's data comes from the structured decision block the harness is standardising (one marked block per decision holding the question, context, options with pros and cons, recommendation with reasoning, authority, status and task link). Until that parser lands, `decision-options.ts` supplies the option labels and the recommendation, and the other parts render from the Markdown body.

Review-surface UI code waits on the owner's wireframe approval. The owner rejected the shipped Review tab and asked for a wireframe loop, so no Review card, feed screen or tuning screen code is written until the owner approves a wireframe ([Phase F0](#phase-f0-wireframe-round)). This doc specifies the data model and the API, and proposes the wireframe below for approval.

### Wireframe proposal for approval

A proposal for the owner to approve or change in [Phase F0](#phase-f0-wireframe-round). It lists each screen's regions from top to bottom at 390 px wide; the rendered wireframe images are F0's deliverable.

Feed screen:

1. Top bar: profile picker (Focus by default), a filter chip showing the active filter, a search control.
2. Counts strip: decisions, blockers and questions waiting, each a tap-to-filter chip.
3. New-items pill, only when items arrived above the reading position.
4. Card rows, one per item: a kind icon and priority on the left; title on two lines at most; store name and the reason line below; on the right, for a decision, the recommended option's short label with an approve control. A swipe left reveals Bury and Snooze.
5. The focus fold: "18 more, buried by focus", which opens the rest in place.
6. Bottom tabs: Feed, Reviewed, Goals, Settings.

Opened decision, full-screen sheet:

1. Header: back, title, store and task link, a feedback control.
2. Outline row: Question, Context, Options, Recommendation, Full context; tapping jumps to the section.
3. Question, then Context, each with a collapse control.
4. Options, one block per option: letter and label, pros as a list, cons as a list, a Choose control and an "add a note" field. The recommended option carries a mark.
5. Recommendation: the chosen letter, the reasoning and how its cons are handled.
6. Answer bar, pinned above the keyboard: the selected option, a general-feedback field, Send; undo for five seconds after sending.

Settings screen: profiles (weights as sliders with numeric entry, kind weights, filter, sort mode, focus limit), buried items with their rules, and the app's feedback entry.

Wireframe round F0 coverage. Images are in `docs/designs/evidence/mobile-review-feed/screenshots/`, each at 390 px (`-390.png`) and 1280 px (`-1280.png`); the HTML sources and the screenshot script are in `docs/designs/evidence/mobile-review-feed/wireframes/` (`node screenshot.mjs <dir with node_modules/playwright> <wireframes dir> <output dir>`). Every region carries a dark label in the image. The proposal lists no regions for the opened blocker, so those rows follow the blocker description in [Review cards](#review-cards). At 1280 px the opened screens show the side panel beside a short feed, as Review cards specifies for 1024 px and wider.

| Screen | Region in the proposal | Image(s) |
| --- | --- | --- |
| Feed | 1 Top bar: profile picker, filter chip, search | `feed-390.png`, `feed-1280.png` |
| Feed | 2 Counts strip: decisions, blockers, questions chips | `feed-390.png`, `feed-1280.png` |
| Feed | 3 New-items pill | `feed-390.png`, `feed-1280.png` |
| Feed | 4 Card rows: kind icon and priority, two-line title, store, reason line, recommended label with approve, swipe-left Bury and Snooze | `feed-390.png`, `feed-1280.png` |
| Feed | 5 Focus fold | `feed-390.png`, `feed-1280.png` |
| Feed | 6 Bottom tabs | `feed-390.png`, `feed-1280.png` |
| Opened decision | 1 Header: back, title, store and task link, feedback | `decision-390.png`, `decision-1280.png` |
| Opened decision | 2 Outline row | `decision-390.png`, `decision-1280.png` |
| Opened decision | 3 Question and Context, each with a collapse control | `decision-390.png`, `decision-1280.png` |
| Opened decision | 4 Options: letter and label, pros, cons, Choose, note field, recommended mark | `decision-390.png`, `decision-1280.png` |
| Opened decision | 5 Recommendation: chosen letter, reasoning, how cons are handled | `decision-390.png`, `decision-1280.png` |
| Opened decision | 6 Answer bar: selected option, general feedback, Send, undo | `decision-390.png`, `decision-1280.png` |
| Opened blocker | Header, outline row, what it waits on, why, what unblocks it, unblock form, full context | `blocker-390.png`, `blocker-1280.png` |
| Settings | Profiles: weight sliders with numeric entry, kind weights, filter, sort mode, focus limit | `settings-390.png`, `settings-1280.png` |
| Settings | Buried items with their rules | `settings-390.png`, `settings-1280.png` |
| Settings | App feedback entry | `settings-390.png`, `settings-1280.png` |

T-0.1 check by the builder: every row above names a region present in both widths (all eight PNGs were opened and read), so neither AC has an uncovered region. The outline row's "Full context" target appears as a collapsed section at the end of both opened screens.

### Feedback capture

Every card and every screen has a feedback control. The owner picks what the feedback is about, and the server files it as a Beads issue in the store configured for that target, with a comment on the source item linking to it ([D-4](#d-4)):

| Target | About | Default store |
|---|---|---|
| `item` | This decision, blocker or task | The item's own store |
| `decision-process` | The decision framework itself | Configured; none by default |
| `decision-format` | How decisions are written and structured | Configured; none by default |
| `app` | beads-ui itself | Configured; the deployment's own store for beads-ui |

The filed issue carries the feedback text, the target, a link to the source item and decision id where there is one, the screen, the app version and the viewport. It enters the target store's normal backlog, so no new routing machinery is needed: whoever works that store picks it up. A target with no store configured hides that choice and says so, rather than filing somewhere unexpected. Feedback attached to an answer stays with the answer, as the web app already records it; this path is for feedback that is not an answer.

### The client-store boundary

A client's stores live in the client's own repositories and are shown only by the beads-ui deployment on the client's machines. The personal deployment on host-1, which is the one the phone opens, must never read them. Two independent checks enforce that ([D-5](#d-5)):

1. The per-host repository allowlist of D-18, unchanged in meaning, now applied to every new path this design adds: feed sources, review items, cross-store edges counted for `unblocks`, goal joins, saved filters, profiles, burying rules, feedback targets and any future notification payload.
2. A tenant guard. Each deployment declares its own tenant and a list of remote patterns that belong to other tenants. A store whose git remote matches another tenant's pattern is refused even when it is allowlisted, and the health line counts the refusals without naming the store.

A review item with no repository is dropped and counted, never shown. An edge to a store the deployment cannot read counts as no data, never as zero blockers. The phone reaches only the personal deployment, through the owner's tailnet; client deployments stay on the client's own network and transport, as the web app design already sets out.

### Phone delivery

The phone app is the web app installed to the home screen from app-portal's `/beads` path on host-1 ([D-1](#d-1)). The manifest already declares standalone display, so it opens without browser controls. beads-ui still registers no service worker: app-portal's shell owns the single service worker, and Web Push, when it is added, is the portal's subscription carrying beads-ui notifications, tracked with the existing mobile-push follow-up. The feed works pull-first without push.

The same build covers the later surfaces. An Android e-ink tablet installs it from Chrome ([web.dev, Installation](https://web.dev/learn/pwa/installation)) and turns on an e-ink display mode: no animation, no colour-only meaning, high contrast and larger touch targets, also chosen automatically under `prefers-reduced-motion`. A desktop shell, when the macOS or Windows epic starts, wraps the same build in Electron or Tauri. If a measured gap appears that the home-screen app cannot close, such as push that does not arrive or a need for widgets or share-sheet intake, Capacitor wraps the same build for iOS without a UI rewrite.

> **Feedback Round 1:** Does this approach feel right? What's missing?
> - <enter feedback here>

## Data Model

### Feed item and card

```text
FeedItem {
  key: string                 # stable: "<store>/<issue id>" or "held/<item id>/<decision id>"
  kind: "decision" | "blocker" | "question" | "goal-check" | "task"
  store: string               # allowlisted repository; never absent
  issue?: IssueRef            # the Beads issue, when there is one
  review?: ReviewRef          # the review item, when there is one
  title: string
  priority?: 0..4
  features: { [k]: number | "missing" }   # f_k values, 0..1
  rank: number
  reason: string[]            # the two or three largest weighted terms, already worded
  waits_on_owner: boolean
  resurfaced?: BuryRule       # set when a bury rule just released it
}

DecisionCard {                # opened decision, built from the structured decision block
  id: string                  # "D-3"
  question: string
  context: Markdown
  options: [{ key, label, pros: string[], cons: string[], recommended: boolean }]
  recommendation: { option: string | null, reasoning: Markdown, con_handling?: Markdown }
  authority?: string
  status: string
  full_context_ref: string    # where the whole body is read from
  parse: "structured" | "options-only" | "markdown-only"
}

ReviewSource {                # the seam to the held store today and the review database later
  list(scope, allowlist): ReviewItem[]
  body(item): Markdown
  decisions(item): DecisionCard[] | ParseError
  answer(item, decision, choice, feedback): AnswerReceipt
}
```

`parse` tells the card which disclosure level it can draw: `options-only` is today's `decision-options.ts` output, `structured` the full block once its parser lands, `markdown-only` the fallback.

### Configuration

Defaults, read at call time from the user's `beads-ui.toml` (never from a repository's own file, as with `[hosts]`):

```toml
[feed]
page_size = 30
default_profile = "focus"

[feed.value]
source = "composite"          # or "metadata"
value_key = "score"           # used when source = "metadata"
value_cap = 20
beta = 1.0                    # read from [goals.alignment] when that table exists

[feed.features]
unblocks_cap = 16
blocks_depth = 3
age_cap_days = 30
due_window_days = 7

[feed.profiles.focus]
mode = "score"
focus_limit = 12
filter = "waits:owner"
weights = { priority = 0.30, value = 0.25, owner = 0.20, unblocks = 0.15, age = 0.05, due = 0.05, kind = 0.0 }
kind_weights = { decision = 1.0, blocker = 0.9, question = 0.6, goal-check = 0.5, task = 0.3 }

[feedback.targets]
app = "<repo>"                # unset hides the target
decision-process = "<repo>"
decision-format = "<repo>"

[hosts]
allow_repos = ["..."]         # D-18, unchanged
tenant = "personal"           # D-5
other_tenant_remotes = ["github.com/<client-org>/*"]
```

Valid values: weights and kind weights are finite numbers from 0 to 1; `page_size` an integer from 5 to 100; `focus_limit` 0 (off) to 200; the caps positive integers; `blocks_depth` 0 to 5. The server reads the table at each request and reports an out-of-range value on the health line, falling back to the built-in default for that key only.

### Feed state file

What the owner changes from the phone is written by the server to `feed-state.json` in its state directory (mode 0600), never into the hand-edited TOML. The effective profile is the TOML default overlaid with the state file's copy of that profile.

```text
FeedState {
  version: 1
  profiles: { [name]: Profile }          # edited or added from the phone
  active_profile: string
  buried: [{ key, rule: BuryRule, at }]
  revision: integer                      # bumped on every write; a write naming a stale revision is refused
}
```

A `FeedStateStore` interface wraps the file so the state can move into the review database later without changing callers.

### Feed API

Version 1, under the browser-session routes, every route filtered by the allowlist and the tenant guard:

| Route | Request | Answer |
|---|---|---|
| `GET /api/feed` | `profile`, `filter`, `cursor`, `limit` | `{items: FeedItem[], cursor: string or null, snapshot: string, problems: [...]}` |
| `GET /api/feed/counts` | `profile`, `filter` | `{total, by_kind, buried, new_since: <snapshot>}`; cheap, no card bodies |
| `GET /api/feed/items/:key` | | The full card: `DecisionCard[]` or the blocker or question detail, plus the issue |
| `GET /api/feed/profiles` | | Effective profiles and the active one, with `revision` |
| `PUT /api/feed/profiles/:name` | Profile and `revision` | 204, or 409 on a stale revision |
| `POST /api/feed/bury` | `{key, rule, revision}` | 204 |
| `DELETE /api/feed/bury/:key` | `revision` | 204 |
| `POST /api/feedback` | `{target, about?, text, context}` | 201 with the filed issue id, or 422 when the target has no store |

The cursor is opaque to the client and encodes the snapshot key (the store heads digest plus the profile and filter digest) and the last card's `(rank, key)`. A later page under the same snapshot continues exactly; under a newer snapshot it continues below the last `(rank, key)` and `counts.new_since` reports how many now rank above. Answers go through the existing answer and dispatch routes of the web app design, keyed by the card's `review` reference.

## Integration

| System | What the feed uses | State on 2026-12-12 | If it is late |
|---|---|---|---|
| Review source (held store) | Review items, bodies, option data, answers | Live; option data through `decision-options.ts` | Cards show the Markdown body and a typed answer |
| Structured decision-block parser (harness, tracked privately) | Question, context, pros, cons and reasoning as fields | In progress | Cards stay at `options-only` |
| Review database migration (tracked privately) | A later `ReviewSource` and `FeedStateStore` behind the same interfaces | In progress | The held store and the state file stay |
| Goals system (BU-ylx.11.3) | Alignment `A_i`, goal check-ins, the goal graph view | Design draft; G1 guard built | `A_i = 0`, no `goal-check` cards, the Goals tab links to the board filtered by goal |
| Curation metadata | `value`, `effort` and optional inputs | Written by the fleet's curation scorer on most issues | `f_value` is missing and marked |
| app-portal | `/beads` member, the service worker, later Web Push | Live on the personal pair | Open `/beads/` directly |
| Web app Review, composer and dispatch | Answer, unblock and prompt paths | Built; Review UI frozen pending the wireframe | No change |

### Modular sub-system fit

Not a new sub-system: the feed is a view of the beads-ui web app, and its ranking is a module of the shared core published with it. It answers question 5 of the modular build model as follows. It extends the Review queue reducer and its sort, the core filter grammar, the decision-options model, the goals alignment score and the D-18 allowlist; it absorbs no other code. The mod's Review view and the MCP App share the same problem (ordering review items) and read the same core module ([Phase F6](#phase-f6-parity-install-and-goals-entry)). Nothing here is private, so it all stays in this public repository.

## Implementation Phases

<!-- doc:ac-rules:mirror:begin -->
- Every AC is independently testable — a test can fail if only this AC is violated.
- Every AC is falsifiable — "works correctly" is not an AC.
- Use EARS as the default for textual behavioral ACs: `When <trigger>, the system shall <response>` (event-driven); `While <state>` / `Where <feature>` (state-driven / optional); `If <condition>, then the system shall <response>` (unwanted-behavior / failure path). When a decision table, state machine, formula, executable Gherkin, property, or contract expresses the behavior more clearly, wrap it in an `<!-- ac-format: <value> ... --> ... <!-- /ac-format -->` scope (`decision-table` / `state-machine` / `formula` / `gherkin` / `property` / `contract`; unmarked ACs default to `ears`). Full per-format `ac-format` schemas are normative at `task-authoring-standards.md` § Per-Format AC Schemas — **always check that live source directly for the current schemas before relying on this reminder; this mirrored block itself can drift out of date and must never be treated as authoritative on its own.**
- At least one failure-path AC per public function changed — EARS `If <condition>, then the system shall …`, or the marked format's own negative-path convention (a decision table's infeasible-combination row, a state machine's invalid-transition row, a formula's invalid-input row).
- Replacement/refactor tasks: inventory the existing behaviors, then a parity AC for each (preserved, or intentionally dropped + reason).
<!-- doc:ac-rules:mirror:end -->

<!-- doc:ac-rigor:mirror:begin -->
- Ship each AC as an executable test where feasible; commit failing tests first.
- Mandate at least one NON-MOCKED behavioral assertion per behavior; do not mock the primary inputs; gate on mutation score, and treat line coverage as a floor, not a target.
- Spec the WHAT (I/O, edge cases, failure paths, parity), NOT the HOW (internal data structures, algorithm, naming); over-constraining internals degrades quality.
- Exit gates are harness-enforced, runnable predicates (run the suite; fresh-context diff review against the ACs), never self-declared "done".
- The full standard is `task-authoring-standards.md` § Spec-Rigor Standards (research R-1780610095). **Always check that live source directly before relying on this reminder; this mirrored block itself can drift out of date and must never be treated as authoritative on its own.**
<!-- doc:ac-rigor:mirror:end -->

### Build order

| Batch | Phases | Gate before it starts |
|---|---|---|
| 1 | F0 wireframe round; F1 ranking and filters; F2 tenant guard | None. F1 and F2 change no Review surface |
| 2 | F3 feed API; F5 feedback API | The owner approves an F0 wireframe, so the contract matches the screens |
| 3 | F4 phone feed and review surfaces; F5 feedback UI | The same approval |
| 4 | F6 parity, install and goals entry | F4 live; the goal graph entry also waits on goals Phase G3 |

The owner's wireframe approval gates batches 2 to 4. When the F0 task and its children are filed, that gate is wired as a dependency edge from each batch-2 to batch-4 task to the F0 task.

### Phase F0: Wireframe round

- **Scope:** rendered wireframes of the feed, the opened decision, the opened blocker and the settings screen at 390 px and 1280 px, from the [proposal](#wireframe-proposal-for-approval), with made-up content.
- **Deliverables:** images committed under `docs/designs/evidence/mobile-review-feed/`, and this doc's Feedback Round updated with the owner's answer.
- **Tasks + acceptance criteria:**
  - **T-0.1 Wireframe images**
    - [ ] `When the round is published, the images shall show every region the proposal lists for each of the four screens at both widths.`
    - [ ] `If a region in the proposal has no counterpart in an image, then the round shall not be published.`
- **Exit gate:** the owner's approval or change request is recorded in this doc's Approval Log.

### Phase F1: Ranking and filters in core

- **Scope:** the score, its explanation, profiles and bury rules as pure functions in the shared core, and the widened filter grammar.
- **Deliverables:** core modules for feed ranking and the feed filter, with unit tests over fixture stores; `index.ts` exports.
- **Tasks + acceptance criteria:**
  - **T-1.1 Score and reason**
    - [ ] `When a profile has every weight at zero, the system shall order items exactly as the Review queue's priority, impact, age and id order.`
    - [ ] `When an item has no value or effort metadata, the system shall set its value feature to missing, score it as 0 and include "missing value" in its reason.`
    - [ ] `When goals exist for an item, the system shall compute its value input as the composite times one plus beta times alignment, matching the goals design's formula on the shared fixture.`
    - [ ] `When an item is scored, the system shall return a reason listing its largest weighted terms in descending order, at most three.`
    - [ ] `If a weight is outside 0 to 1 or not finite, then the system shall reject the profile and name the key.`
  - **T-1.2 Filter grammar**
    - [ ] `When a filter names any Beads issue field or a metadata key by dotted path, the system shall apply it with the comparison its operator names.`
    - [ ] `If a filter names a key no open store carries, then the system shall refuse it with the accepted keys.`
    - [ ] `If a comparison's value does not match the field's type, then the system shall refuse the term and name it.`
  - **T-1.3 Bury rules**
    - [ ] `When a bury rule's condition becomes true, the system shall return the item to the feed with a resurfaced mark.`
    - [ ] `While a bury rule's condition is false, the system shall leave the item out of the feed and count it under buried.`
  - **T-1.4 Focus limit**
    - [ ] `Where a profile sets a focus limit N, the system shall return the first N items and one fold entry counting the rest.`
- **Exit gate:** `npm run test:commit` passes and a fresh-context review of the diff against T-1.x finds no gap.

### Phase F2: Tenant guard

- **Scope:** the tenant declaration and the other-tenant remote check beside the D-18 allowlist, on every read and write path the feed adds.
- **Deliverables:** an extension of `apps/web/server/allowlist.ts`; server tests with a fixture store whose remote matches another tenant.
- **Tasks + acceptance criteria:**
  - **T-2.1 Refuse another tenant's store**
    - [ ] `If an allowlisted store's git remote matches an other-tenant pattern, then the system shall not read it and shall count it on the health line without naming it.`
    - [ ] `If the tenant declaration is missing or malformed, then the system shall read no store and report the reason on the health line.`
  - **T-2.2 Every path**
    - [ ] `When a review item carries no repository, the system shall drop it and count it.`
    - [ ] `If a feedback target, saved filter or bury rule names a store the deployment may not read, then the system shall refuse it and name the rule that refused it.`
    - [ ] `When an item has a blocks edge into a store the deployment may not read, the system shall mark its unblocks count as no data.`
- **Exit gate:** `npm run test:commit` passes, including a test that asserts zero items, bodies or counts from the other-tenant fixture reach any feed or feedback response.

### Phase F3: Feed API

- **Scope:** the [Feed API](#feed-api) routes, the cursor and the counts call. Starts after F0 approval.
- **Deliverables:** server routes and tests; the state file and its interface.
- **Tasks + acceptance criteria:**
  - **T-3.1 Pages**
    - [ ] `When the feed is requested without a cursor, the system shall return at most page_size items and a cursor.`
    - [ ] `When the next page is requested under the same snapshot, the system shall return the following items with no item repeated or skipped.`
    - [ ] `When the stores change between pages, the system shall continue below the last returned rank and key and report how many items now rank above in counts.`
    - [ ] `If a cursor is malformed or from another profile or filter, then the system shall answer 400 and return no items.`
  - **T-3.2 First page speed**
    - [ ] `When the first page is requested on the 2,000-task fixture, the system shall answer within 1 second at the 95th percentile on a warm server, with a body under 100 KB.`
  - **T-3.3 State writes**
    - [ ] `If a profile or bury write names a stale revision, then the system shall answer 409 and leave the state file unchanged.`
- **Exit gate:** `npm run test:commit` passes and the T-3.2 timing test is green on host-1.

### Phase F4: Phone feed and review surfaces

- **Scope:** the feed, the opened cards, the Reviewed list, the settings screen and the e-ink mode, as the approved wireframe shows them. Starts after F0 approval.
- **Deliverables:** `apps/web` and `packages/web-ui` components; e2e journeys at the existing `touch-390` and `desktop-1280` cells; a WebKit browser project added to the e2e harness; screenshots of every state committed under `docs/designs/evidence/mobile-review-feed/`.
- **Tasks + acceptance criteria:**
  - **T-4.1 Scroll**
    - [ ] `When the reader scrolls within one screen of the last loaded card, the system shall load the next page with no next-page control.`
    - [ ] `When new items rank above the reading position, the system shall show a pill with their count and leave the visible cards in place.`
  - **T-4.2 Card disclosure**
    - [ ] `When a decision card opens, the system shall show its question, context, every option with pros and cons, and the recommendation with reasoning, each expanded.`
    - [ ] `When a part's collapse control is used, the system shall hide only that part and keep the outline entry that reopens it.`
    - [ ] `If the decision's structured block does not parse, then the system shall show the sanitised Markdown body and a typed answer and shall draw no option card.`
  - **T-4.3 Answer**
    - [ ] `When an option is chosen and sent, the system shall move the card to the Reviewed list with the option, the feedback, the time and its dispatch state.`
  - **T-4.4 E-ink mode**
    - [ ] `While e-ink mode is on or prefers-reduced-motion is set, the system shall run no transition or animation.`
- **Exit gate:** the e2e journeys pass in Chromium and WebKit, the screenshots are committed, and a reviewer who did not build the change judges them against the approved wireframe.

### Phase F5: Feedback capture

- **Scope:** `POST /api/feedback` (batch 2) and the feedback control on cards and screens (batch 3).
- **Tasks + acceptance criteria:**
  - **T-5.1 Filing**
    - [ ] `When feedback is sent for a target with a configured store, the system shall file one Beads issue there carrying the text, the target, the source link and the context, and shall comment the issue's id on the source item.`
    - [ ] `If the target has no configured store, then the system shall answer 422 and file nothing.`
    - [ ] `If filing succeeds but the source comment fails, then the system shall report the filed issue id and the comment failure.`
- **Exit gate:** `npm run test:commit` passes, and one piece of feedback per target is filed and read back on host-1.

### Phase F6: Parity, install and goals entry

- **Scope:** the mod's Review view ordered by the active profile; the home-screen install on a phone through app-portal; the goal entry on cards once goals Phase G3 ships.
- **Tasks + acceptance criteria:**
  - **T-6.1 Mod parity**
    - [ ] `When the mod's Review view and the web feed read the same store with the same profile, the system shall order their items identically.`
  - **T-6.2 Install**
    - [ ] `When the app is added to an iPhone home screen from the portal's /beads path, it shall open standalone and load the feed's first page.`
  - **T-6.3 Goal entry**
    - [ ] `When a card's item serves a goal, the system shall show the goal and open the goal graph centred on it.`
- **Exit gate:** T-6.1 test passes; T-6.2 is shown by phone screenshots committed with the change; T-6.3 by an e2e journey.

### New tasks the phases need

Named here, not filed. Each goes under BU-mg2.8, the mobile epic.

| Task | Phase | Relates to |
|---|---|---|
| Phone feed and decision card wireframe round | F0 | BU-mg2.3.17.2 and the private Review-tab task it gates |
| Core feed ranking with reasons, profiles, bury rules and the widened filter grammar | F1 | BU-mg2.3.17.2 |
| Tenant guard beside the per-host allowlist | F2 | BU-mg2.3.17.4 |
| Feed API with keyset cursor, counts and the feed state file | F3 | The private infinite-scroll task |
| Phone feed, opened cards, Reviewed list and settings | F4 | BU-mg2.3.17.1, BU-mg2.3.17.2 and the private decision-parts task |
| WebKit project in the e2e harness | F4 | |
| E-ink display mode | F4 | BU-mg2.9 |
| Feedback capture API, routing config and control | F5 | |
| Mod Review ordered by the active feed profile | F6 | BU-mg2.3 |
| Home-screen install check and install instructions | F6 | BU-mg2.8 |

> **Feedback Round 1:** Does the phasing feel right: too big, too small? Should anything move earlier or later?
> - <enter feedback here>

## Implementation Audit

| # | Phase | Section / Decision | Verified | Notes |
|---|-------|--------------------|---------|-------|
| 1 | N/A | **Design Overview filled**: confirm the `## Design Overview` section above is filled in with concrete implementation knowledge, not left as a stub | - [ ] | |
| 2 | F0 | Wireframe approved and recorded | - [ ] | |
| 3 | F1 | D-2 score, reasons, filters, bury rules | - [ ] | |
| 4 | F2 | D-5 tenant guard on every path | - [ ] | |
| 5 | F3 | Feed API and cursor | - [ ] | |
| 6 | F4 | D-1 and D-3 phone surfaces, WebKit, e-ink | - [ ] | |
| 7 | F5 | D-4 feedback filing | - [ ] | |
| 8 | F6 | Mod parity, install, goal entry | - [ ] | |

**Audit completed:** not yet.

## Risks and Mitigations

| # | Risk | Impact | Mitigation |
|---|------|--------|------------|
| 1 | Default weights put the wrong items on top | The owner stops trusting the feed | Every card shows its reason; the zero-weight profile reproduces today's order; the F4 calibration note adjusts weights in config |
| 2 | A client store is added to the personal allowlist by mistake | Client data on the phone | The tenant guard refuses it by remote pattern independently of the allowlist (F2) |
| 3 | The first page stays slow because the server still builds the whole review read | The feed feels broken on a phone | T-3.2 sets a measured budget; the counts call is separate; the review source caches by store heads |
| 4 | iOS evicts the home-screen app's storage | Lost settings | All state is server-side; the client stores nothing it cannot reload |
| 5 | The structured decision parser is late | Cards show only options and Markdown | `parse` levels make the fallback explicit; no partial cards |
| 6 | The wireframe round stalls | Batches 2 to 4 wait | F1 and F2 proceed; the proposal is concrete enough to approve or edit in one pass |
| 7 | Feedback targets point at a store the owner never reads | Feedback is lost | Unset targets are hidden, and each filed issue is commented on its source item, so it is visible from the card |

## Design Decisions

<!-- /doc:region name="overview" -->

<!-- doc:region name="decisions" kind="replaceable" -->

### Decision Summary

| # | Decision | Options Considered | Recommended (AI) | Chosen | Diverged? | Rationale | Status |
|---|----------|-------------------|------------------|--------|-----------|-----------|--------|
| D-1 | iOS delivery | (a) installable web app through app-portal, (b) Capacitor wrapper, (c) native SwiftUI | (a) | (a) | No | The ask names "a single ios web app"; one build serves phone, e-ink tablet and desktop; Capacitor stays the measured next step | `✅ Resolved by driver (Opus)` |
| D-2 | Feed ranking and where its tuning lives | (a) weighted features with call-time defaults and a server state file, (b) the same score with tuning in browser storage, (c) a learned ranker, (d) plain multi-key sorts | (a) | (a) | No | Tunable and explainable, keeps the approved alignment term, state survives iOS storage eviction | `✅ Resolved by driver (Opus)` |
| D-3 | The review card and its disclosure | (a) compact row, opened card fully expanded with per-part collapse, side panel or sheet, (b) fully expanded cards inline, (c) one card at a time | (a) | (a) | No | Matches the expand-by-default ask and keeps the feed scannable; UI waits on the wireframe | `✅ Resolved by driver (Opus)` |
| D-4 | Feedback capture and routing | (a) Beads issues in a configured store per target, with a source comment, (b) comments on the source item only, (c) GitHub issues | (a) | (a) | No | Reaches the owners' backlog with no new machinery and stays inside the tenant | `✅ Resolved by driver (Opus)` |
| D-5 | The client-store boundary on a personal deployment | (a) the D-18 allowlist alone, (b) the allowlist plus a tenant guard by remote pattern, (c) a tenant field in each store's own config | (b) | (b) | No | Two independent checks for the one leak the owner named | `✅ Resolved by driver (Opus)` |

### Decision Details

<a id="d-1"></a>

#### D-1: iOS delivery — `✅ Resolved by driver (Opus)`

<!-- format-decision:begin id="D-1" task="BU-0u5" -->
**Context.** The ask names "my beads-ui ios app" and, in the same message, "a single ios web app", with an Android e-ink tablet and a macOS or Electron app later. The web app already emits a standalone manifest and leaves the one service worker to app-portal. The beads-ui design keeps mobile toolchains out of the Node monorepo.

##### (a) Installable web app through app-portal

**Pros:**

- One build for the phone, the e-ink tablet and a later desktop shell.
- Ships with no app store, signing or review.
- Web Push for home-screen apps exists on iOS 16.4 and later, through the portal's service worker.

**Cons:**

- iOS has no install prompt, and each installed copy has its own storage, which iOS may evict.
- WebKit rendering and input differ from Chromium, and the e2e harness runs Chromium only.
- The phone needs the tailnet client to reach host-1.

##### (b) Capacitor wrapper around the same build

**Pros:**

- Native push, widgets and share-sheet intake through plugins.
- Reuses the web build with no UI rewrite.

**Cons:**

- An Xcode project, signing and a TestFlight or App Store lane to keep.
- App Review guideline 4.2 can reject an app that is mostly a repackaged website.

##### (c) Native SwiftUI

**Pros:**

- The most native feel and full platform access.

**Cons:**

- A second UI written from scratch, iOS only, so Android and desktop need more work again.
- No reuse of the shared React components or their tests.

##### Recommendation

> **Decision:** `✅ Resolved by driver (Opus)` — (a) Installable web app through app-portal.
<!-- decision-record: chosen-option=(a); ai-family=claude; ai-model=us.anthropic.claude-opus-5-5; ai-effort=UNVERIFIED; ai-profile=architect -->
<!-- decision-lineage: decision-id=BU-0u5/D-1; decision-topic=how the beads-ui review feed reaches iOS; governs=apps:web,surface:mobile; normalized-proposition=the phone app is the web app installed to the home screen through app-portal, with a Capacitor wrapper as the measured next step; applicability=phase:F4,F6; outcome-id=; relation=different-question; related-decision-id=BU-mg2.5.3/D-15; supersedes=; approval-log-decision-id=; approval-actor=; approval-date=; approval-commit= -->

Gate 0 holds: the ask itself names the form as an iOS web app, and an installed home-screen app with its own icon and standalone window is that app, so no requirement is narrowed. The Cons are handled this way. All state lives on the server, so storage eviction or a second install loses nothing, and an install page in Settings shows the Add to Home Screen steps. Phase F4 adds a WebKit project to the e2e harness so WebKit behaviour is tested before it ships. The tailnet client is already how every device reaches the app ([web access procedure](../procedures/web-access.md)). If push proves unreliable or widgets or share-sheet intake are needed, option (b) wraps the same build; that is a two-way door because nothing in (a) is thrown away.
<!-- format-decision:end -->

---

<a id="d-2"></a>

#### D-2: Feed ranking and where its tuning lives — `✅ Resolved by driver (Opus)`

<!-- format-decision:begin id="D-2" task="BU-0u5" -->
**Context.** The ask wants a recommendation feed the owner can tune and filter by every Beads field and metadata key, and wants low-priority work buried until it matters. The goals design's approved ruling has beads-ui views order by the alignment-scaled value score where goals exist. Settings that change in a live session are read at call time.

##### (a) Weighted features, call-time defaults and a server-written state file

**Pros:**

- Every weight is visible and tunable, and each card says why it ranks where it does.
- Keeps the approved alignment term and reproduces today's Review order at zero weights.
- Phone edits land in one server file that iOS storage eviction cannot touch.

**Cons:**

- The default weights are judgment until checked against the owner's own ordering.
- A state file is per deployment, so two deployments do not share tuning.
- More configuration surface to validate.

##### (b) The same score, tuning kept in browser storage

**Pros:**

- No server write path.

**Cons:**

- Lost when iOS evicts storage, and separate on every installed copy and device.
- The mod cannot read it, so the Claude Code view and the phone would order differently.

##### (c) A learned ranker

**Pros:**

- Could adapt to the owner's behaviour without manual tuning.

**Cons:**

- No training log exists yet.
- Its ordering cannot be explained or tuned directly, which the ask asks for.

##### (d) Plain multi-key sorts only

**Pros:**

- Already built in the Review view.

**Cons:**

- Cannot combine priority, unblocking power, age and alignment into one order, so the bottlenecks do not surface on their own.

##### Recommendation

> **Decision:** `✅ Resolved by driver (Opus)` — (a) Weighted features with call-time defaults and a server-written state file.
<!-- decision-record: chosen-option=(a); ai-family=claude; ai-model=us.anthropic.claude-opus-5-5; ai-effort=UNVERIFIED; ai-profile=architect -->
<!-- decision-lineage: decision-id=BU-0u5/D-2; decision-topic=how the mobile feed ranks items and where tuning is stored; governs=core:feed,apps:web; normalized-proposition=feed rank is a weighted sum of bounded features over Beads fields with call-time defaults and a server-written profile and bury state; applicability=phase:F1,F3; outcome-id=; relation=different-question; related-decision-id=BU-ylx.11.2/D-8; supersedes=; approval-log-decision-id=; approval-actor=; approval-date=; approval-commit= -->

Option (d) stays available inside (a) as `mode = "sort"`. The Cons are handled as follows. The judgment in the default weights is visible on every card, the zero-weight profile is the known-good order, and Phase F4's live check records how the default top 20 compares with the owner's own top 20 so the weights are corrected in config. One deployment serves the phone today, and the `FeedStateStore` interface lets the review database hold the state later so deployments can share it. The configuration surface is bounded by the valid-value table and a per-key fallback reported on the health line.
<!-- format-decision:end -->

---

<a id="d-3"></a>

#### D-3: The review card and its disclosure — `✅ Resolved by driver (Opus)`

<!-- format-decision:begin id="D-3" task="BU-0u5" -->
**Context.** The ask wants decisions and blockers in a structured form with progressive disclosure, expand and collapse, or a side panel. The owner's earlier words on the decision UI ask for every part shown by default, each collapsible, with an outline and a formatted full-context view. The owner rejected the shipped Review tab, so Review UI code waits on an approved wireframe.

##### (a) Compact feed row; opened card fully expanded with per-part collapse; side panel wide, sheet on the phone

**Pros:**

- The feed stays scannable on a phone while an opened card shows everything by default.
- The same card works as a side panel on a wide screen, so keyboard review down the feed keeps working.
- Reuses the option card, undo and fallback rules of ADR 0010.

**Cons:**

- Two levels to design and test instead of one.
- Opening a card is one tap more than reading it inline.

##### (b) Fully expanded cards inline in the feed

**Pros:**

- Nothing to open.

**Cons:**

- A decision with four options fills several phone screens, so the feed becomes unreadable as a list.

##### (c) One card at a time

**Pros:**

- Strong focus on the current decision.

**Cons:**

- Loses the overview of what else is waiting.
- The web app design already rejected focus mode as the primary layout.

##### Recommendation

> **Decision:** `✅ Resolved by driver (Opus)` — (a) Compact row, fully expanded opened card, side panel or sheet.
<!-- decision-record: chosen-option=(a); ai-family=claude; ai-model=us.anthropic.claude-opus-5-5; ai-effort=UNVERIFIED; ai-profile=architect -->
<!-- decision-lineage: decision-id=BU-0u5/D-3; decision-topic=the layout and disclosure of review cards in the mobile feed; governs=apps:web,view:feed; normalized-proposition=feed rows are compact and an opened card shows every decision part expanded by default with per-part collapse, as a side panel when wide and a sheet on a phone; applicability=phase:F0,F4; outcome-id=; relation=different-question; related-decision-id=BU-mg2.5.3/D-1; supersedes=; approval-log-decision-id=; approval-actor=; approval-date=; approval-commit= -->

The UI is built only after the owner approves the Phase F0 wireframe, which shows both levels so they are judged together. The two-level cost is covered by one card component used at both widths and by e2e journeys at 390 px and 1280 px in two browsers. The extra tap is offset by the approve control on the compact row, which answers a decision with its recommendation without opening it, with the five-second undo.
<!-- format-decision:end -->

---

<a id="d-4"></a>

#### D-4: Feedback capture and routing — `✅ Resolved by driver (Opus)`

<!-- format-decision:begin id="D-4" task="BU-0u5" -->
**Context.** The ask wants feedback on the app itself and on the decision framework and decision format. The people who act on it work from Beads backlogs. A client's feedback must stay in the client's stores.

##### (a) A Beads issue in a configured store per target, with a comment on the source item

**Pros:**

- Lands in the backlog of whoever owns the target, with no new routing system.
- Each target can point at a different store, so the client deployment points at client stores.
- The source item shows a link to the feedback.

**Cons:**

- Each target needs a store configured, and an unconfigured target cannot take feedback.
- Two writes, the issue and the source comment, can partly fail.

##### (b) A comment on the source item only

**Pros:**

- One write, no configuration.

**Cons:**

- Feedback about the app or the decision framework has no source item of its own and would sit on whatever item was open, out of its owners' sight.

##### (c) GitHub issues

**Pros:**

- The usual channel for an open-source project's app feedback.

**Cons:**

- A second tracker the fleet does not work from, and a network call outside the tailnet.
- Wrong for decision feedback, which can concern private work.

##### Recommendation

> **Decision:** `✅ Resolved by driver (Opus)` — (a) A Beads issue per target store, with a source comment.
<!-- decision-record: chosen-option=(a); ai-family=claude; ai-model=us.anthropic.claude-opus-5-5; ai-effort=UNVERIFIED; ai-profile=architect -->
<!-- decision-lineage: decision-id=BU-0u5/D-4; decision-topic=where feedback from the mobile feed is stored and routed; governs=apps:web,api:feedback; normalized-proposition=feedback is filed as a Beads issue in a configured store per target and linked from its source item; applicability=phase:F5; outcome-id=; relation=different-question; related-decision-id=; supersedes=; approval-log-decision-id=; approval-actor=; approval-date=; approval-commit= -->

The configuration Con is handled by hiding an unconfigured target and saying why, and by defaulting item feedback to the item's own store, which always exists. The partial-failure Con is handled by filing first and reporting a failed source comment with the filed id, so nothing is lost and the owner sees what to retry. Feedback targets pass the tenant guard, so a client deployment cannot be configured to file into a personal store.
<!-- format-decision:end -->

---

<a id="d-5"></a>

#### D-5: The client-store boundary on a personal deployment — `✅ Resolved by driver (Opus)`

<!-- format-decision:begin id="D-5" task="BU-0u5" -->
**Context.** The ask says a client's stores must not appear in the iOS app and must be available only from the client's machines. D-18 of the web app design already filters every read through a per-host allowlist that fails closed, and rejected a denylist because it would name private repositories on the employer host. The phone opens the personal deployment.

##### (a) The D-18 allowlist alone, applied to every new path

**Pros:**

- Nothing new to configure.
- Already built and tested.

**Cons:**

- One hand-edited list is the only barrier, so a single mistaken entry exposes a client store on the phone.

##### (b) The allowlist plus a tenant guard by remote pattern

**Pros:**

- Two independent checks: a mistaken allowlist entry is still refused when its remote belongs to another tenant.
- The patterns sit on the personal host, where naming the client's organisation reveals nothing to the client, which is the reverse of the case D-18 rejected.

**Cons:**

- A client repository with an unexpected remote does not match the pattern, so the guard misses it.
- One more table to keep right.

##### (c) A tenant field in each store's own config

**Pros:**

- Each store says what it is.

**Cons:**

- A repository's own file is the one source beads-ui does not trust for access, and a store that omits the field passes.

##### Recommendation

> **Decision:** `✅ Resolved by driver (Opus)` — (b) The D-18 allowlist plus a tenant guard by remote pattern.
<!-- decision-record: chosen-option=(b); ai-family=claude; ai-model=us.anthropic.claude-opus-5-5; ai-effort=UNVERIFIED; ai-profile=architect -->
<!-- decision-lineage: decision-id=BU-0u5/D-5; decision-topic=keeping client stores off the personal deployment the phone opens; governs=apps:web,privacy:tenant; normalized-proposition=every feed read and write passes the per-host allowlist and a tenant guard that refuses stores whose remote matches another tenant; applicability=phase:F2; outcome-id=; relation=different-question; related-decision-id=BU-mg2.5.3/D-18; supersedes=; approval-log-decision-id=; approval-actor=; approval-date=; approval-commit= -->

Gate 0 keeps the requirement whole. The missed-remote Con is bounded because the allowlist still has to admit the store first, so a leak needs two independent mistakes; the health line also counts every store opened by tenant, which makes an unexpected one visible. The extra table is read at call time and validated with the allowlist, and a missing or malformed tenant declaration reads no store at all.
<!-- format-decision:end -->

---

> **Feedback Round 1:** Your approval/feedback on each decision:
> 1. D-1: <approval or feedback>
> 2. D-2: <approval or feedback>
> 3. D-3: <approval or feedback>
> 4. D-4: <approval or feedback>
> 5. D-5: <approval or feedback>
> - <enter feedback here>

## Open Questions

1. **[RESOLVED]** Should burying an item also defer it for the agents that work its store?
   - **Resolution:** No. Burying is the owner's view only and writes nothing to the issue. Deferring work for agents is a status change with its own Beads command, and folding it into a view gesture would change agents' queues without the owner meaning to.
2. **[RESOLVED]** Should the phone feed show fleet health, such as broken hosts or failing services?
   - **Resolution:** Not in this design. Machine and service health belong to the app-portal console, tracked privately; the feed shows only items stored in Beads. A Beads issue filed for a broken host appears in the feed like any other task.

> **Feedback Round 1:** Your thoughts on the open questions:
> 1. <!-- Response to question 1 -->
> 2. <!-- Response to question 2 -->
> - <enter feedback here>

<!-- /doc:region name="decisions" -->

<!-- doc:region name="feedback_rounds" kind="append_only" -->

## Feedback Rounds

No feedback rounds recorded.

<!-- /doc:region name="feedback_rounds" -->

<!-- doc:region name="approval_log" kind="append_only" -->

## Approval Log

| Date | Decision | Actor | Notes |
|---|---|---|---|
| 2026-12-12 | BU-0u5/D-1 | Driver (Opus 5.5) | (a): installable web app through app-portal; Capacitor wraps the same build if a measured gap appears. |
| 2026-12-12 | BU-0u5/D-2 | Driver (Opus 5.5) | (a): weighted features over Beads fields, call-time defaults, server-written profiles and bury rules. |
| 2026-12-12 | BU-0u5/D-3 | Driver (Opus 5.5) | (a): compact row, opened card fully expanded with per-part collapse; UI waits on the F0 wireframe. |
| 2026-12-12 | BU-0u5/D-4 | Driver (Opus 5.5) | (a): feedback filed as a Beads issue in a configured store per target, linked from its source. |
| 2026-12-12 | BU-0u5/D-5 | Driver (Opus 5.5) | (b): the D-18 allowlist plus a tenant guard by remote pattern. |

<!-- /doc:region name="approval_log" -->
