---
slug: solution-windows-commands
type: note
phase: discuss
order: 20
parentSlug: discussions
dependsOn:
  - problem-windows-commands
  - built-in-agents-embed-the-pi-sdk
title: Support for agents on Windows
summary: Solve the problem now, or say that Windows is not tested.
updatedAt: 2026-12-28T06:07:25.361Z
---

Solves [Commands keep running on Windows](page:problem-windows-commands).

[[hyperagentic:question:q-windows-commands]]

## Decision

[Agents on Windows are not tested](/initiatives/software-atelier/views/decisions#record-agents-on-windows-are-not-tested). Only the sentence in the documentation is left to write.

## What is already decided

- [Built-in agents embed the Pi SDK](/initiatives/software-atelier/views/decisions#record-built-in-agents-embed-the-pi-sdk)

## Options

| Option | What it does | Cost |
| --- | --- | --- |
| Say that it is not tested | The documentation says that built-in agents are not tested on Windows, and what can keep running | Very small |
| Use a job object | Windows can put an agent and all its commands into one group, and end them together | Medium. It needs native calls and a machine with Windows for the tests |
| Leave it | Nobody knows until it happens | None |
