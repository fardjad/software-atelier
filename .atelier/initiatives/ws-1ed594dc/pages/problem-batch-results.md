---
slug: problem-batch-results
type: note
phase: discover
order: 13
parentSlug: agentic-problems
title: Batches cannot be partly completed
summary: One acknowledgment closes every comment in a signal, even if some of
  the work failed.
updatedAt: 2026-12-26T19:30:34.679Z
---

Solved on 2026-12-26 by [tracked tasks](page:solution-tracked-tasks). This page describes the situation before that.

## The problem

When you send several comments together, the agent can only complete them together. If three are done and one fails, the agent has to close all four or leave all four open. Either way, the status you see is wrong.

## What happened before

- One acknowledgment resolves every comment in the signal with the same summary (`src/application/atelier-service.ts:991`).
- A signal has one status and one summary. Neither can say which comment failed or why.
- If the claim expires halfway through, the next agent receives the whole batch and is not told what was already done.
