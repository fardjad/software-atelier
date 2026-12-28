---
slug: problem-visible-chain
type: problem-brief
phase: discover
order: 10
title: The way from a problem to its solution is not visible
summary: You cannot see what belongs to a problem, or what is missing.
updatedAt: 2026-12-28T10:17:44.326Z
---

You can see all problems, all discussions, and the plan. But you cannot see which of them belong together, or what is missing on the way from a problem to finished work.

## Example

"Pages about open work count as settled" has a discussion, and you made the decision. Nobody has planned the work. Atelier shows nothing about this: the problem and its discussion look the same as before, and the plan is empty. You only notice it if you remember it.

## What we know

- The discussion of a problem links to it, and a decision links to the question that it answers. Atelier uses these links only to find what is drifted.
- A step of the plan has no link to a problem or a discussion (`PlanStep` in `src/playbooks/hyperagentic/schemas.ts`). The chain breaks there.
- The list in What is left is written by hand, so it can become wrong.
- You choose the pages for an iteration one by one. Nothing says which of them belong together.

## Continue

The proposal and the decisions are in [Show the chain of each problem](page:solution-visible-chain).
