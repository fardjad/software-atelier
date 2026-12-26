---
slug: problem-overwritten-edits
type: note
phase: discover
order: 14
parentSlug: agentic-problems
title: Edits can overwrite each other
summary: Pages, records, and comments are saved without checking whether they
  changed since they were read.
updatedAt: 2026-12-26T17:16:57.185Z
---

## Status

Fixed on 2026-12-26 in the working tree, not committed yet. Changes take a shared lock, comments are saved one file at a time, and saves can be rejected when the content has changed. The browser editor always checks. Command-line callers have to pass `--if-revision`, so a caller that leaves it out can still replace newer content. The description below is the behavior before the fix.

## The problem

If a person and an agent edit the same page at the same time, the last one to save wins. The other edit disappears without a warning. The same applies to two agents.

## What happens today

- `patch-page` reads the page, applies the edits, and saves the whole page. It does not check whether the page changed in between (`src/application/atelier-service.ts:500`).
- Page and record writes accept no expected version. Pages have an `updatedAt` time, but saving does not compare it.
- Saving comments rewrites the whole comment folder and deletes any file that was not in the list it read earlier (`src/infrastructure/persistence/filesystem-workspace-repository.ts:217`). A comment added while an agent acknowledges a signal can therefore be deleted.
- The server and the CLI run as separate processes on the same files, so this can happen with one person and one agent.

The time between reading and saving is short within one command. It is much longer for an agent that reads a page, thinks for a minute, and then replaces the whole page.
