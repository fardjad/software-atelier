---
slug: solution-two-reviews
type: note
phase: discuss
order: 17
parentSlug: discussions
dependsOn:
  - problem-two-reviews
  - findings-go-back-up-to-a-limit
title: Send the findings of several reviews
summary: What happens if two reviews find something in one step.
updatedAt: 2026-12-28T06:07:23.758Z
---

Solves [Two reviews at the same time](page:problem-two-reviews).

[[hyperagentic:question:q-two-reviews]]

## Decision

[Findings of parallel reviews go back together](/initiatives/software-atelier/views/decisions#record-findings-of-parallel-reviews-go-back-together). The work is not planned yet.

Whoever plans it has to cover a review that never finishes, for example because it fails or waits for you. The findings of the other one must not wait for it forever.

## What is already decided

- [Findings of a review go back up to a limit](/initiatives/software-atelier/views/decisions#record-findings-go-back-up-to-a-limit)

## Options

| Option | What happens | Cost |
| --- | --- | --- |
| Wait for the other review | When all running reviews are done, their findings go back together, as one round | The first findings wait a little |
| One after the other | The second findings go back when the first are corrected | The same step runs twice, and uses two rounds |
| Leave it | You click once | None |
