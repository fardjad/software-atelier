---
slug: solution-tracked-tasks
type: note
phase: discuss
order: 22
parentSlug: agentic-solutions
dependsOn:
  - problem-batch-results
  - problem-plan-handoff
title: Tracked tasks
summary: Turn signals into stored tasks with an owner, an expiry, and their own result.
updatedAt: 2026-12-26T17:20:56.890Z
---

Addresses [Batches cannot be partly completed](page:problem-batch-results) and part of [Plans cannot be handed out](page:problem-plan-handoff).

## Proposal

A signal remains the record of what you asked for. A task becomes the record of work being done. One signal can create several tasks, and related comments can share one task. Each task links back to its source comments.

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
    Done --> [*]
    Failed --> [*]
```

## Example

You send four comments and the third one fails. Today the agent can only complete the whole batch. With tasks, three comments resolve with their own results and the third stays open with a reason.

## Tradeoffs

A smaller alternative is to let an agent acknowledge individual comments in a signal. That solves partial results with much less work, but it does not support dependencies or plan steps.

External agents that only use `listen` and `ack` need a simple path: one signal becomes one task, and `ack` completes it.

Recovering a task is only safe if repeating it does not repeat its edits. Agents therefore have to pass the revision they read when they save (`--if-revision`).

## How we would know it works

Stop an agent halfway through a task. Another agent finishes it, no edit is applied twice, and the first agent can no longer save.
