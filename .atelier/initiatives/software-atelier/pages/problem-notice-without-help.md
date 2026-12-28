---
slug: problem-notice-without-help
type: problem-brief
phase: discover
order: 16
title: A notice does not say what to do
summary: '"No agent with the role editor is there" leaves you alone.'
updatedAt: 2026-12-28T10:17:48.799Z
---

If no agent has the role that a task needs, the task waits, and Atelier says: "No agent with the role editor is there". You asked about this notice twice, because it does not say what you can do.

## Example

You comment on a page. The controller is stopped. Claude Code is connected, but only as engineer. The comment waits for an editor, and nothing says that you can start the controller or give Claude Code that role.

## What we know

- The text comes from `reasonToWait` in `src/application/task-routing.ts`.
- There are three ways out: choose another agent for the task, give a connected agent the role, or start the controller.

## Continue

The options and the decision are in [Say what you can do when a task waits](page:solution-notice-without-help).
