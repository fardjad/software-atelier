---
slug: problem-long-task-context
type: problem-brief
phase: discover
order: 22
title: A long task gets slow and expensive
summary: The context of an agent grows during a long task.
updatedAt: 2026-12-28T10:17:51.725Z
---

Each turn of an agent sends its whole context to the model. In a long task, most of it is about work that is already done.

## Example

A plan step renames a word in 80 files. For the last file, the agent still sends everything that it read for the first 79.

## What we know

- When the context is full, Pi summarizes it. That costs a call as well, and details can get lost.
- Each task starts with an empty context, so this is only about long tasks.
- Caching makes repeated context cheaper, but not free. How much this costs in practice was not measured.

## Continue

The options and the decision are in [A fresh context during a long task](page:solution-long-task-context).
