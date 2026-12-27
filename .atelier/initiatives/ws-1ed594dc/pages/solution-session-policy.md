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
  - dec-agentic-reply-agent
title: Context reuse and resets
summary: Decide when an instance keeps its context for a related task and when
  it starts with an empty one.
updatedAt: 2026-12-27T02:15:55.829Z
---

Addresses [One session pays for everything](page:problem-expensive-context). It applies to [Built-in agents](page:solution-agent-workers).

## What is decided

- Tasks that you send together about the same page form a task group. One instance gets the group, and each comment still gets its own result. If one of them needs your answer, the agent finishes the others first.
- A reply to a comment, or another follow-up in the same thread, goes to the instance that still has the context, if that was recent. The default is 30 minutes, and you can change it for each agent. A later reply goes to the same agent, but starts with an empty context and the earlier comments of the thread.
- A message that you type in a console continues the context of that instance, until you use `/clear`, the idle time is over, or an unrelated task needs the instance.
- Every other task starts with an empty context. Fixed rules decide this, not a model.

## What happens to an idle instance

An idle instance keeps its context for the idle time, so that a follow-up can continue. After that, the context is cleared. An instance above the minimum stops.

An unrelated task goes to an instance with an empty context first, and then to a new instance if the maximum allows it. Only if neither is possible does it go to an instance that is waiting for a follow-up, and that instance clears its context.

## Ideas for later

An instance could call `reset_context` during a long task, which clears its context and gives it the original task again.

A plan step could also go to the instance that did the step it depends on. Being about the same page is a weak reason, because two comments on one page can be unrelated.

## Example

You comment on the authentication diagram and then ask a follow-up in the same thread. The same instance handles both. A spelling comment that you send later goes to an instance with an empty context.

## Tradeoffs

Reuse avoids reading pages again, but the instance may rely on an old version. It has to check revisions before editing. Reuse also resends a longer history with each request. That is cheap while the provider still has it cached and expensive afterwards, so reuse should depend on the time since the last turn. See [Agent cost and caching](page:solution-agent-cost).

Measure whether reusing a context lowers the cost before adding more rules. Using another model to choose the instance adds a cost to every task and should wait until simple rules prove insufficient.
