---
slug: solution-tracked-tasks
type: note
phase: discuss
order: 22
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-claim-expiry
  - dec-agentic-plan-step-tasks
  - dec-agentic-safe-writes
  - dec-agentic-superseded
  - dec-agentic-tracked-tasks
  - problem-batch-results
  - problem-plan-handoff
title: Tracked tasks
summary: Turn signals into stored tasks with an owner, an expiry, and their own result.
updatedAt: 2026-12-26T19:30:34.679Z
---

Addresses [Batches cannot be partly completed](page:problem-batch-results) and part of [Plans cannot be handed out](page:problem-plan-handoff).

The [first plan](page:agentic-plan) built this on 2026-12-26, except for the parts that this page says come later.

## Proposal

A signal remains the record of what you asked for. A task becomes the record of work being done. Each comment or plan step in a signal gets its own task, and an agent can finish related tasks together with one summary. Each task links back to its source, which can be a comment or a plan step. Comments and plan steps stay separate models. Tasks are stored locally, so the result of a plan step is also saved in the shared plan.

Signals already have claims that expire. Tasks would use the same rule: an agent claims a task for a limited time and renews the claim while it works. If the agent stops, another agent can take over, and the first one can no longer save a result.

```mermaid
stateDiagram-v2
    [*] --> Blocked: has unfinished dependencies
    [*] --> Ready
    Blocked --> Ready: dependencies done
    Ready --> Running: claimed
    Running --> Ready: claim expired or retry
    Running --> NeedsInput: question for a human
    NeedsInput --> Ready: answered
    Running --> Done: result checked
    Running --> Failed: retries used up
    Running --> Replaced: decision changed
    Done --> [*]
    Failed --> [*]
    Replaced --> [*]
```

The [first plan](page:agentic-plan) does not include dependencies between tasks or replacing a task when a decision changes, so the states Blocked and Replaced come later. The section about a changed decision below describes that later part.

## Example

You send four comments and the third one fails. Three comments resolve with their own results and the third stays open with a reason.

## When a decision changes

A task records which decisions it applies. If you change one of them, the task is replaced by a new one, and the agent stops at the next safe point, which is between two saves. The new task lists the pages that were already changed, so they are corrected too.

For example, an agent has updated one of three pages to "15 minutes" when you change the decision to 10. It stops, and the new task updates all three pages to 10.

Atelier can stop its own agents. It cannot stop an external agent, but it withdraws the claim, so that agent can no longer complete the task.

## Tradeoffs

A smaller alternative is to let an agent acknowledge individual comments in a signal. That solves partial results with much less work, but it does not support dependencies or plan steps.

External agents that only use `listen` and `ack` need a simple path: `ack` completes all tasks of a signal that are still running.

Recovering a task is only safe if repeating it does not repeat its edits. Agents therefore have to pass the revision they read when they save (`--if-revision`).

## How we would know it works

Stop an agent halfway through a task. Another agent finishes it, no edit is applied twice, and the first agent can no longer save.
