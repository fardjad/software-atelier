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
updatedAt: 2026-12-28T16:25:02.644Z
---

Solves [A crash can save half a change](page:problem-half-saved).

[[hyperagentic:question:q-half-saved]]

## Decision

[Atelier finishes a change after a crash](/initiatives/software-atelier/views/decisions#record-atelier-finishes-a-change-after-a-crash). Its steps are in [the plan](page:visible-chain-plan).

Whoever plans it has to cover one more case: somebody changes a file, for example with Git, after the crash and before the next start. Atelier must not overwrite that. It can compare the file with its state from before the change, and report it if it is different.

## What is already decided

- [One command can make several edits](/initiatives/software-atelier/views/decisions#record-one-command-can-make-several-edits)
- [Changes to an old revision are rejected](/initiatives/software-atelier/views/decisions#record-changes-to-an-old-revision-are-rejected)

## Options

| Option | How it works | Cost |
| --- | --- | --- |
| Finish it after the crash | Atelier first writes all new contents into one file in `.atelier/.local/`, then replaces the real files, and deletes that file. If the file is still there at the next start, Atelier finishes the change | A small change in one place. Each large change writes its data twice |
| Only report it | Atelier saves which files belong together, and `atelier validate` says that a change is incomplete | Smaller, but you or an agent has to repair it |
| Leave it | Nothing changes | None, but a half-saved change stays unnoticed |

The files are only replaced in one place, so the first option covers all callers.

## What is built

Recovery is active in this workspace. Before Atelier replaces several files, it saves the whole change in one file. When an interrupted save is safe to finish, the next command or the web app finishes it.

If somebody changed a file in between, Atelier keeps the prepared save in `.atelier/.local/unfinished/` and leaves the workspace files as they are. Validation names which files were saved, which are still pending, and which changed. Compare them with the saved contents and remove the saved change file after you resolve it. A saved change from a format Atelier cannot read is kept in the same folder.
