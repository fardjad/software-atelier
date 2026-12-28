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
updatedAt: 2026-12-28T20:16:34.173Z
---

Solves [The published version is old](page:problem-old-release).

[[hyperagentic:question:q-old-release]]

## Decision

The earlier decision, [Commits are pushed and the release waits](/initiatives/software-atelier/views/decisions#record-commits-are-pushed-and-the-release-waits), was about the first 57 commits only. On 2026-12-28 you wrote that it is no longer valid and that you want to plan and release, and you chose to plan the release:

[[hyperagentic:question:q-7cb61360]]

[It is replaced by Plan the release of 0.3.0](/initiatives/software-atelier/views/decisions#record-plan-release-0-3-0). The release is planned and checked, but nothing is pushed and nothing is published to npm until you give a separate go-ahead after the checks.

On 2026-12-28 you wrote on this page that there is no need for another gate after the checks: bump the version to 0.3.0, run the steps of [the plan](page:release-0-3-0), then push and keep watching until CI is green, the binaries are released, npm has 0.3.0, and the run logs no error or warning. Asked whether that is already the separate go-ahead that Plan the release of 0.3.0 asks for, you chose "Yes, push after the plan without asking again":

[[hyperagentic:question:q-1b95f6ce]]

That is [Push 0.3.0 after the plan without asking again](/initiatives/software-atelier/views/decisions#record-push-0-3-0-after-the-plan).

The problem is still open: npm has the old names until 0.3.0 is published.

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

The plan for the release is in [the plan section of this line](page:release-0-3-0).
