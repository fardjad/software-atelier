---
slug: solution-plan-routing
type: note
phase: discuss
order: 25
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-plan-capability
  - problem-plan-handoff
  - solution-capabilities
  - solution-tracked-tasks
title: Plan steps with a capability
summary: Give each plan step one kind of work, its dependencies, and its own
  acceptance checks.
updatedAt: 2026-12-26T18:38:26.884Z
---

Addresses [Plans cannot be handed out](page:problem-plan-handoff).

## Proposal

Each plan step gets exactly one capability, a list of steps it depends on, and acceptance checks. Atelier turns the steps into [tracked tasks](page:solution-tracked-tasks) and offers each one when its dependencies are done. Signals and plans then use the same task system.

The plan does not name a model, provider, or worker. Changing which model handles `implement` does not change the plan.

One agent remains responsible for combining the results and checking the whole plan.

## Example

```yaml
id: T3
title: Keep the task when a session resets
capability: implement
dependsOn: [T2]
acceptance:
  - The new session receives the original task and its sources.
  - The reset does not create a second task.
```

## Tradeoffs

One capability per step makes routing simple, but it can encourage plans that are split too finely. Split a step only when each part can be checked separately. Work that cannot be separated stays in one step.

Existing plans have no capability or dependencies. They need a visible default and must not be guessed at silently.

This page describes the format only. It does not contain a plan for this work.
