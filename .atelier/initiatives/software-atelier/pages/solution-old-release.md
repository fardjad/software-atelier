---
slug: solution-old-release
type: note
phase: discuss
order: 11
parentSlug: discussions
dependsOn:
  - problem-old-release
  - old-names-are-removed-at-once
  - upgrades-are-a-gate-with-a-prompt
title: When to release version 0.3.0
summary: Release now, or solve the data problems first.
updatedAt: 2026-12-28T06:06:55.208Z
---

Solves [The published version is old](page:problem-old-release).

[[hyperagentic:question:q-old-release]]

## Decision

[Commits are pushed and the release waits](/initiatives/software-atelier/views/decisions#record-commits-are-pushed-and-the-release-waits). The first 57 commits went to GitHub on 2026-12-28.

The problem is only half solved: npm still has the old names. When you want to release, comment here.

## What is already decided

- [Old names are removed at once](/initiatives/software-atelier/views/decisions#record-old-names-are-removed-at-once)
- [Upgrades are a gate with a prompt](/initiatives/software-atelier/views/decisions#record-upgrades-are-a-gate-with-a-prompt)

## Options

| Option | Good | Bad |
| --- | --- | --- |
| Release now | The work is safe, and new users get the current names | The two problems with saved data are still in it. They are in 0.2.0 as well |
| Solve the data problems first | Version 0.3.0 has fewer known problems | The work stays on this machine for longer |
| Push without a release | The work is safe, and the version can wait | npm keeps the old names |

Before a release, I would check for sensitive data, try the upgrade on a workspace from 0.2.0, and write release notes about the new names.
