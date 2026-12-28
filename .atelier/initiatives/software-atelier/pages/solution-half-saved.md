---
slug: solution-half-saved
type: note
phase: discuss
order: 12
parentSlug: discussions
dependsOn:
  - problem-half-saved
  - one-command-can-make-several-edits
  - changes-to-an-old-revision-are-rejected
title: Save changes completely or not at all
summary: How Atelier can finish a change after a crash.
updatedAt: 2026-12-28T05:37:27.440Z
---

Solves [A crash can save half a change](page:problem-half-saved).

[[hyperagentic:question:q-half-saved]]

## What is already decided

- [One command can make several edits](/initiatives/software-atelier/views/decisions#record-one-command-can-make-several-edits)
- [Changes to an old revision are rejected](/initiatives/software-atelier/views/decisions#record-changes-to-an-old-revision-are-rejected)

## Options

| Option | How it works | Cost |
| --- | --- | --- |
| Finish it after the crash | Atelier first writes all new contents into one file in `.atelier/.local/`, then replaces the real files, and deletes that file. If the file is still there at the next start, Atelier finishes the change | A small change in one place. Each large change writes its data twice |
| Only report it | Atelier saves which files belong together, and `atelier validate` says that a change is incomplete | Smaller, but you or an agent has to repair it |
| Leave it | Nothing changes | None, but a half-saved change stays unnoticed |

## Recommendation

Finish it after the crash. The files are only replaced in one place, so this covers all callers.
