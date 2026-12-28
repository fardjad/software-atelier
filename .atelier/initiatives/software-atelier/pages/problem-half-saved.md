---
slug: problem-half-saved
type: problem-brief
phase: discover
order: 12
title: A crash can save half a change
summary: Changes that belong together are saved one file after the other.
updatedAt: 2026-12-28T10:17:47.130Z
---

An agent often changes several pages and records together. Atelier checks all of them first, so a conflict saves nothing. But then it replaces the files one after the other. If it crashes in between, only a part is saved.

## Example

An agent accepts a decision and changes three pages with it. The power goes out after the second file. The decision is accepted and one page is new, but the other two still have the old text. Nothing says that they belong together.

## What we know

- Each single file is safe: Atelier writes a temporary file and then renames it (`writeFileAtomic` in `src/infrastructure/persistence/filesystem-repository.ts`).
- Nobody has reported this so far. It needs a crash within a few milliseconds.
- Git can show what is half done, if the state before was committed.

## Continue

The options and the decision are in [Save changes completely or not at all](page:solution-half-saved).
