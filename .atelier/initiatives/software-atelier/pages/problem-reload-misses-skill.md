---
slug: problem-reload-misses-skill
type: problem-brief
phase: discover
order: 18
title: A reload sometimes misses a new skill
summary: Seen in 2 of 36 reloads under heavy load. The cause is not known.
updatedAt: 2026-12-28T10:17:49.790Z
---

You can reload an agent so that it finds new skills and servers and keeps its context. Under heavy load, the skill or the tools of a new server were missing after 2 of 36 reloads.

## Example

You add a skill for commit messages and click **Reload**. The agent works on without it, and nothing says so. A second reload finds it.

## What we know

- The cause is not known.
- The test is `a reload keeps the context and finds a new skill and server` in `src/agent-manage.test.ts`. It passes in normal runs.
- It was only seen while many tests ran at the same time.

## Continue

The options and the decision are in [Make a reload reliable](page:solution-reload-misses-skill).
