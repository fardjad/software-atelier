---
slug: problem-low-level-operations
type: note
phase: discover
order: 12
parentSlug: agentic-problems
title: Agents rebuild the same steps
summary: Common work has no single command, so each agent assembles it from
  small ones and may skip a step.
updatedAt: 2026-12-26T17:20:56.305Z
---

## The problem

Applying an approved decision takes many separate steps: read the decision, find the affected pages, patch each one, update questions and diagrams, check drift, reconcile, and validate. The agent has to remember the sequence and run it correctly every time. A skipped step leaves the workspace inconsistent without an error.

## What happens today

- The CLI offers small, general commands for pages and records. No command covers a complete piece of work such as "apply this decision".
- `patch-page` applies several edits to one page together (`src/model/markdown-patch.ts:138`). There is no equivalent across several pages or records.
- A Playbook can add collections, validators, migrations, and server routes. It cannot add an operation that agents can call (`src/model/playbook.ts:262`).
- `atelier --skill` prints the same instructions, about 6 KB, for every agent and every task (`src/cli.ts:29`). The sequences live in that text and are not enforced by code.
