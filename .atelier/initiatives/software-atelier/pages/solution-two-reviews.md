---
slug: solution-two-reviews
type: note
phase: discuss
order: 17
parentSlug: discussions
dependsOn:
  - problem-two-reviews
  - findings-go-back-up-to-a-limit
  - reviews-of-a-plan-run-one-after-the-other
title: Send the findings of several reviews
summary: What happens if two reviews find something in one step.
updatedAt: 2026-12-28T12:01:30.495Z
---

Solves [Two reviews at the same time](page:problem-two-reviews).

[[hyperagentic:question:q-two-reviews]]

## Decision

[Reviews of a plan run one after the other](/initiatives/software-atelier/views/decisions#record-reviews-of-a-plan-run-one-after-the-other). It came from your comment, and replaces the earlier decision to send the findings together. Its step is in [the plan](page:visible-chain-plan).

| | Today | With the earlier decision | With this decision |
| --- | --- | --- | --- |
| Two reviews of the same step | Run at the same time, if the plan allows it | Run at the same time | The second waits until the first has passed |
| Both find something | You send the second findings with a click | Atelier collects them | Cannot happen in a plan that follows the rule |
| What has to be built | Nothing | New code for collecting, and for a review that never finishes | One sentence in the instructions, and a warning in `atelier validate` |

"One after the other" in the options below means something else: there, both reviews run at the same time, and only their findings go back in turn.

## What is already decided

- [Findings of a review go back up to a limit](/initiatives/software-atelier/views/decisions#record-findings-go-back-up-to-a-limit)

## Options

| Option | What happens | Cost |
| --- | --- | --- |
| Wait for the other review | When all running reviews are done, their findings go back together, as one round | The first findings wait a little |
| One after the other | The second findings go back when the first are corrected | The same step runs twice, and uses two rounds |
| Leave it | You click once | None |
