---
slug: solution-long-task-context
type: note
phase: discuss
order: 22
parentSlug: discussions
dependsOn:
  - problem-long-task-context
  - the-architect-writes-small-steps
  - related-tasks-share-a-context
  - track-agent-cost-and-use-caching
title: A fresh context during a long task
summary: The architect writes small steps, and each one starts with an empty context.
updatedAt: 2026-12-28T12:03:16.936Z
---

Solves [A long task gets slow and expensive](page:problem-long-task-context).

[[hyperagentic:question:q-long-task-context]]

## Decision

[The architect writes small steps](/initiatives/software-atelier/views/decisions#record-the-architect-writes-small-steps). Its step is in [the plan](page:visible-chain-plan):

- The instructions of the architect and the prompt of **Write the plan from the pages** say when to split a step. They say nothing about it today (`src/playbooks/hyperagentic/roles.ts` and `templates.ts`).
- A step has to be small enough to finish in one go, but it must still end with a project that works. In the example of the 80 files, the check for old names is only complete after the last of the four steps.
- Steps that change the same files depend on each other, so that two agents do not edit them at the same time.

Each step already starts with an empty context, so nothing else has to change.

## What is already decided

- [Related tasks share a context](/initiatives/software-atelier/views/decisions#record-related-tasks-share-a-context)
- [Track agent cost and use caching](/initiatives/software-atelier/views/decisions#record-track-agent-cost-and-use-caching)

## Options

| Option | How it works | Risk |
| --- | --- | --- |
| The agent starts over | It writes down what is done and what is left, clears its context, and continues with the original task | It can forget something that it did not write down |
| Smaller steps | The architect splits long steps when it writes the plan | More steps to review, and more handovers |
| Leave it to Pi | Pi summarizes when the context is full | The agent works with a large context until then |
