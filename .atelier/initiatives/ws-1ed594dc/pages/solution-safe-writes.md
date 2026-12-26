---
slug: solution-safe-writes
type: note
phase: discuss
order: 21
parentSlug: agentic-solutions
dependsOn:
  - problem-overwritten-edits
title: Safe writes
summary: Reject a save when the page or record changed since the agent read it.
updatedAt: 2026-12-26T17:10:00.686Z
---

Addresses [Edits can overwrite each other](page:problem-overwritten-edits).

## Proposal

Every page and record read returns a revision. A write can include the revision it was based on. If the stored revision is different, Atelier rejects the write and returns the current revision, so the agent can read again and retry.

The check and the save have to happen under one lock, because the server and the CLI are separate processes. Comments need a different fix: change only the affected comment files and stop rewriting the folder.

## Example

An agent reads a page at revision 12. You edit it in the browser, which creates revision 13. The agent then saves its version based on revision 12. Today your edit is lost. With this change the save fails and the agent has to include your edit.

## Tradeoffs

Making the revision optional keeps existing scripts working, but those scripts can still overwrite edits. Built-in operations should always send it. This proposal protects one page or record at a time. Changing several together is part of [Shared operations](page:solution-operations).

## How we would know it works

Two processes edit the same page from the same revision. One succeeds, the other receives a conflict, and no text is lost. A comment added during an acknowledgment still exists afterwards.
