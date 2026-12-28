---
slug: solution-old-decision
type: note
phase: discuss
order: 13
parentSlug: discussions
dependsOn:
  - problem-old-decision
  - work-restarts-when-its-decision-changes
  - accept-and-apply-is-a-second-button
title: Correct pages after a decision changed
summary: What Atelier does if you only accept a changed decision.
updatedAt: 2026-12-28T05:37:28.184Z
---

Solves [Pages can keep an old decision](page:problem-old-decision).

[[hyperagentic:question:q-old-decision]]

## What is already decided

- [Work restarts when its decision changes](/initiatives/software-atelier/views/decisions#record-work-restarts-when-its-decision-changes)
- [Accept and apply is a second button](/initiatives/software-atelier/views/decisions#record-accept-and-apply-is-a-second-button)

## Options

| Option | What you see | Cost |
| --- | --- | --- |
| Say it when you accept | Next to the buttons: "One page already has the earlier version." You decide if you apply the decision | Small. It uses what the task recorded |
| Always send a correction | After **Accept**, an agent corrects the pages that were already changed | Work starts although you only wanted to save |
| Leave it | The page is marked as drifted | None |

## Recommendation

Say it when you accept. It keeps the rule that **Accept** starts no work, and you no longer miss the case.
