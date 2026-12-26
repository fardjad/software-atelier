---
slug: problem-expensive-context
type: note
phase: discover
order: 11
parentSlug: agentic-problems
title: One session pays for everything
summary: The same model and the same growing context handle judgment, routine
  edits, and large tool output.
updatedAt: 2026-12-26T19:30:50.930Z
---

## The problem

One agent session receives the signal, reasons about it, edits pages, runs checks, and acknowledges it. A model chosen for hard design work also does the routine edits. Every page body and command result stays in its context while it reasons about the next question.

This hurts in three ways:

- Routine edits cost as much per token as design reasoning.
- One large result, such as a failing test log, can crowd out the conversation.
- Unrelated signals share one history. Starting a new session avoids that, but the new session has to read the same pages again.

## What happens today

- `atelier listen` prints a signal to whichever external agent is waiting. Atelier does not start agents, choose models, or manage sessions (`src/cli.ts:252`).
- Compact reads already exist: `outline`, `context --for`, and single-page reads. The full `snapshot` of this workspace is about 629 KB, so choosing the wrong command is expensive.
- Impact telemetry measures how quickly signals are picked up (`src/model/impact-report.ts:240`). It does not record tokens, cost, or model use.

## What we do not know

We have no measurement of how many tokens go to routine work. The savings suggested in the handoff are an assumption until we have a baseline. The script `scripts/measure-agent-workflow.ts` counts CLI calls and the size of their output for two examples, but not tokens.
