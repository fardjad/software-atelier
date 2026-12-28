---
slug: problem-old-release
type: note
phase: discover
order: 11
title: The published version is old
summary: Version 0.2.0 on npm has the old names and commands.
updatedAt: 2026-12-28T05:37:25.383Z
---

Version 0.2.0 on npm still has the old names, commands, and data format. More than 50 commits since then are only on this machine.

## What goes wrong

- Whoever installs Atelier today learns words and commands that no longer exist here.
- If this machine breaks, the work is lost.
- Each further change makes the next release larger and harder to check.

## What we know

- A release starts by itself when a new version in `package.json` reaches the branch `main` on GitHub (`.github/workflows/publish.yml`).
- Version 0.3.0 only knows the new names, so existing workspaces need the upgrade. Atelier stops and prints a prompt for a coding agent.

## Continue

The options and the open question are in [When to release version 0.3.0](page:solution-old-release).
