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
updatedAt: 2026-12-28T05:37:27.692Z
---

Solves [The published version is old](page:problem-old-release).

[[hyperagentic:question:q-old-release]]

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

## Recommendation

Release now. The known problems are not new, and waiting only makes the release larger.
