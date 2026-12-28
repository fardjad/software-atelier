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
updatedAt: 2026-12-28T05:37:27.926Z
---

Solves [Two reviews at the same time](page:problem-two-reviews).

[[hyperagentic:question:q-two-reviews]]

## What is already decided

- [Findings of a review go back up to a limit](/initiatives/software-atelier/views/decisions#record-findings-go-back-up-to-a-limit)

## Options

| Option | What happens | Cost |
| --- | --- | --- |
| Wait for the other review | When all running reviews are done, their findings go back together, as one round | The first findings wait a little |
| One after the other | The second findings go back when the first are corrected | The same step runs twice, and uses two rounds |
| Leave it | You click once | None |

## Recommendation

Wait for the other review. The agent then sees everything at once and does not correct the same step twice.
