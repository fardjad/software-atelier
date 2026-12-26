---
slug: solution-session-policy
type: note
phase: discuss
order: 27
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-session-policy
  - problem-expensive-context
  - solution-agent-workers
title: Session reuse and resets
summary: Decide when a worker keeps its context for related work and when it
  starts again.
updatedAt: 2026-12-26T18:38:30.057Z
---

Addresses [One session pays for everything](page:problem-expensive-context). It applies to [Built-in agent workers](page:solution-agent-workers).

## Proposal

Each worker follows one of three policies: always start fresh, keep context for a set time, or decide for each task. Atelier applies the clear cases itself. For unclear cases, the worker can call `reset_context`, which starts a new session with the original task.

When several sessions are available, prefer one that already handled the same thread or a direct dependency. Being about the same page is a weak reason, because two comments on one page can be unrelated. If all session slots are full, close the least recently used idle session or queue the work.

## Example

You comment on the authentication diagram and then ask a follow-up in the same thread. The same session handles both. A spelling comment on that page goes to a new session.

## Tradeoffs

Reuse avoids reading pages again, but the session may rely on an old version. It has to check revisions before editing. Reuse also resends a longer history with each request. That is cheap while the provider still has it cached and expensive afterwards, so reuse should depend on the time since the last turn. See [Agent cost and caching](page:solution-agent-cost).

Start with new sessions for each task and compare reuse against that. Using another model to choose the session adds a cost to every task and should wait until simple rules prove insufficient.

Session limits, idle time, and how long to wait for a busy worker should be settings. The handoff mentions sixteen kept sessions as an example, not a recommended value.
