---
slug: agentic-solutions
type: decision-log
phase: discuss
order: 20
dependsOn:
  - agentic-problems
title: Agentic execution solutions
summary: Seven separate proposals, the problems they address, and the choices
  needed before planning.
updatedAt: 2026-12-26T17:20:56.693Z
---

## Problems addressed

Each proposal below has its own page and its own decision record. All seven are proposed, so you can accept, change, or drop them one at a time. Examples, test scenarios, and measurements are in [Examples and evaluation](page:agentic-evaluation).

| Proposal | Problem it addresses | Needs first | Hard to reverse |
| --- | --- | --- | --- |
| [Tracked tasks](page:solution-tracked-tasks) | [Batch results](page:problem-batch-results), [plan handoff](page:problem-plan-handoff) | Nothing | Yes |
| [Shared operations](page:solution-operations) | [Rebuilt steps](page:problem-low-level-operations) | Nothing | Yes |
| [Capabilities and permissions](page:solution-capabilities) | [Unlimited agents](page:problem-no-permissions) | Shared operations | Yes |
| [Plan steps with a capability](page:solution-plan-routing) | [Plan handoff](page:problem-plan-handoff) | Tracked tasks, capabilities | Yes |
| [Built-in agent workers](page:solution-agent-workers) | [Expensive sessions](page:problem-expensive-context) | Tracked tasks, shared operations, capabilities | Yes |
| [Session reuse and resets](page:solution-session-policy) | [Expensive sessions](page:problem-expensive-context) | Built-in workers | No |
| [Large output handling](page:solution-output-guards) | [Expensive sessions](page:problem-expensive-context) | Built-in workers | No |

"Needs first" shows technical dependencies. It is not a delivery plan.

## Recommendation

Two foundations are already built: saves can detect conflicting edits, and signal claims expire. Tracked tasks come next if you want partial results, dependencies, or several agents. Shared operations are useful on their own as well.

Hold the last three until we have a cost baseline. Their benefit is a saving that nobody has measured.

## Limits that apply to every proposal

- The current `listen` and `ack` workflow keeps working for external agents.
- Core stays free of methodology. The embedded Playbook uses the same public API as any extension.
- The CLI remains the only agent interface for now, as already decided. Operation definitions should not rule out MCP later.
- Plans never contain model names, providers, or worker IDs.
- No particular hardware or model provider is required.
