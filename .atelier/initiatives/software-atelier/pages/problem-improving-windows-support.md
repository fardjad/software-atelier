---
slug: problem-improving-windows-support
type: problem-brief
phase: discover
order: 110
title: Improve Windows support
summary: Atelier does not find commands that an agent left in the background.
updatedAt: 2026-12-29T18:45:15.477Z
---

When an agent stops, Atelier ends the commands that it started. On Windows, it does not find those that run in the background.

## Example

An agent starts a development server in the background to try a change. You stop the agent. On Linux, the server ends as well. On Windows, it keeps running and blocks its port.

## What we know

- Atelier gives each agent a mark in its environment and searches for it. Windows does not show the environment of other processes (`src/infrastructure/agents/commands.ts`).
- Pi itself ends the commands that it still knows, also on Windows.
- Agents were never tested on Windows.

## Continue

The options and the decision are in [How to improve Windows support](page:solution-improving-windows-support).
