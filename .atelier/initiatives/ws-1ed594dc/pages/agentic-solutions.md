---
slug: agentic-solutions
type: decision-log
phase: discuss
order: 20
dependsOn:
  - agentic-problems
title: Agentic execution solutions
summary: Eight separate proposals, the problems they address, and the choices
  needed before planning.
updatedAt: 2026-12-26T17:17:04.661Z
---

## Problems addressed

Each proposal below has its own page and its own decision record. Safe writes is accepted and built. The other seven are proposed, so you can accept, change, or drop them one at a time. The [original handoff](page:agentic-capabilities-and-improvements) calls some of these settled. I treated them as proposals because you described the document as ideas.

| Proposal | Problem it addresses | Needs first | Hard to reverse |
| --- | --- | --- | --- |
| [Safe writes](page:solution-safe-writes) | [Overwritten edits](page:problem-overwritten-edits) | Nothing | No |
| [Tracked tasks](page:solution-tracked-tasks) | [Stuck signals](page:problem-lost-signals), [plan handoff](page:problem-plan-handoff) | Safe writes | Yes |
| [Shared operations](page:solution-operations) | [Rebuilt steps](page:problem-low-level-operations) | Safe writes | Yes |
| [Capabilities and permissions](page:solution-capabilities) | [Unlimited agents](page:problem-no-permissions) | Shared operations | Yes |
| [Plan steps with a capability](page:solution-plan-routing) | [Plan handoff](page:problem-plan-handoff) | Tracked tasks, capabilities | Yes |
| [Built-in agent workers](page:solution-agent-workers) | [Expensive sessions](page:problem-expensive-context) | Tracked tasks, shared operations, capabilities | Yes |
| [Session reuse and resets](page:solution-session-policy) | [Expensive sessions](page:problem-expensive-context) | Built-in workers | No |
| [Large output handling](page:solution-output-guards) | [Expensive sessions](page:problem-expensive-context) | Built-in workers | No |

"Needs first" shows technical dependencies. It is not a delivery plan.

## Recommendation

Safe writes and expiring signal claims are built, which fixes the faults that affected a single agent. Tracked tasks come next if you want partial results, dependencies, or several agents. Shared operations are useful on their own as well.

Hold the last three until we have a cost baseline. Their benefit is a saving that nobody has measured.

## Limits that apply to every proposal

- The current `listen` and `ack` workflow keeps working for external agents.
- Core stays free of methodology. The embedded Playbook uses the same public API as any extension.
- The CLI remains the only agent interface for now, as already decided. Operation definitions should not rule out MCP later.
- Plans never contain model names, providers, or worker IDs.
- No particular hardware or model provider is required.

## Where the handoff content went

| Handoff section | Now in |
| --- | --- |
| 1 and 2, brief and repository check | The problem pages and the limits above |
| 3, operations | [Shared operations](page:solution-operations), [capabilities](page:solution-capabilities) |
| 4, delegation | [Built-in workers](page:solution-agent-workers), [tracked tasks](page:solution-tracked-tasks) |
| 5, signals, tasks, and plan | [Tracked tasks](page:solution-tracked-tasks), [plan steps](page:solution-plan-routing) |
| 6 and 7, scheduling and resets | [Session reuse and resets](page:solution-session-policy), [built-in workers](page:solution-agent-workers) |
| 8, output and delegation guards | [Large output handling](page:solution-output-guards), [built-in workers](page:solution-agent-workers) |
| 9 and 10, scenarios, evaluation, and delivery order | Left in the handoff for the planning phase |
