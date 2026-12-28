---
slug: solution-long-task-context
type: note
phase: discuss
order: 22
parentSlug: discussions
dependsOn:
  - problem-long-task-context
  - related-tasks-share-a-context
  - track-agent-cost-and-use-caching
title: A fresh context during a long task
summary: Whether an agent can start over in the middle of a task.
updatedAt: 2026-12-28T05:37:28.442Z
---

Solves [A long task gets slow and expensive](page:problem-long-task-context).

[[hyperagentic:question:q-long-task-context]]

## What is already decided

- [Related tasks share a context](/initiatives/software-atelier/views/decisions#record-related-tasks-share-a-context)
- [Track agent cost and use caching](/initiatives/software-atelier/views/decisions#record-track-agent-cost-and-use-caching)

## Options

| Option | How it works | Risk |
| --- | --- | --- |
| The agent starts over | It writes down what is done and what is left, clears its context, and continues with the original task | It can forget something that it did not write down |
| Smaller steps | The architect splits long steps when it writes the plan | More steps to review, and more handovers |
| Leave it to Pi | Pi summarizes when the context is full | The agent works with a large context until then |

## Recommendation

Leave it to Pi, and measure the cost of long tasks first. You wanted no new rules for this before it is measured.
