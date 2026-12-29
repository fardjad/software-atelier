---
slug: problem-brief-delivery-cost-and-outcomes
type: problem-brief
phase: discover
order: 100
title: Better Metrics and Reporting
summary: Atelier records work and model cost, but cannot connect them to
  delivery time or outcomes or show return on investment.
guidance: "Strictly problem-only: describe the pain, who is affected, current
  failure modes, and observable baseline facts. Prefer an inline ```mermaid```
  current-state failure flow or table over long prose. Do NOT put tech stack,
  architecture, packaging, design decisions, or v1 scoping/non-goals here. Use
  Split Out Solutions to move solution choices to Discuss linked back to this
  problem. Save questions for the user with `atelier hyperagentic record upsert
  questions`, and show each one on this page with
  `[[hyperagentic:question:<id>]]`. Do not write them into the text."
updatedAt: 2026-12-29T16:47:05.616Z
---

## Problem Statement

Atelier captures work in pages and records, and built-in agents record the tokens and cost of every model request. These facts are not connected to the work they paid for or to the outcomes it produced, so people cannot see the return on investment of work in Atelier: model spend cannot be attributed to a page, page hierarchy, chain, iteration, or initiative over a time range, the time from creating a problem chain to implementation is not recorded, and delivery outcomes are not measured alongside that work.

## Who Is Affected & Current Failure Modes

- **People deciding whether agent-assisted work is worth its cost.** The **Costs** view shows spend per role, per task, and for the whole initiative, but not which page, chain, or iteration produced it or what outcome it bought.
- **Maintainers and teams trying to improve delivery flow.** They cannot see how long work takes from chain creation to implementation, compare model spend or duration across pages, chains, iterations, models, or worker types, or tell whether faster or cheaper work improved delivery.
- **Teams trying to connect Atelier work to production outcomes.** Delivery history such as production deployments and failures stays outside the workspace, so Atelier cannot show whether work shipped, whether it stayed healthy, or whether spending on the work paid off.

## Current Reality & Evidence

```mermaid
flowchart LR
  W[Pages and chains capture work] --> G[No link from model usage or chain timing to pages, chains, or iterations]
  U[Usage log: per-role and per-task-group model cost] --> G
  G --> ROI[Return on investment cannot be judged]
  I[Atelier Impact: comments, signal latency, drift] --> D[Delivery outcomes not measured]
  P[Production deployment and failure history stays outside Atelier] --> D
  D --> ROI
```

- Atelier records the tokens and cost of every model request and shows them for each role, each task, and the initiative under **Costs** (`docs/user/reference/built-in-agents.md:81`). Usage stays on the local machine in `.local/agents/usage/`; when a service does not report a price, cost can be unknown (`docs/user/reference/built-in-agents.md:81`).
- Each usage entry stores the time, role, instance, optional task-group id, model, token counts, and cost (`src/infrastructure/agents/usage-log.ts:10-28`). It has no page, chain, or iteration reference. The log and the **Costs** view aggregate by role and task group, plus today's total (`src/infrastructure/agents/usage-log.ts:59-92`, `src/infrastructure/web/client/agents/AgentCosts.tsx:16-124`); the UI notes that external agents do not report cost (`src/infrastructure/web/client/agents/AgentCosts.tsx:124`).
- Atelier Impact calculates Core measures from workspace data: human review comments by phase, signal claim latency and turnaround, drift, and page count (`src/model/impact.ts:56-214`), plus recorded measures stored in workspace data (`src/model/impact.ts:11-38,298-301`). Plans can carry measures with a target, but Atelier does not calculate model cost per page, chain, iteration, or time range, nor delivery measures from production events.
- Pages store only `updatedAt`; iterations store `closedAt` and snapshots of archived pages (`src/model/initiative.ts:62-94`). Atelier does not record when a page or chain was created, when each page was archived, or the transitions between problem, discussion, model, and implementation, so the elapsed time from chain creation to implementation cannot be computed from saved workspace data.
- Atelier currently has no record of production deployments, release failures, or service-level delivery readings.
