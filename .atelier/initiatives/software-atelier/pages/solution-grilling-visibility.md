---
slug: solution-grilling-visibility
type: note
phase: discuss
order: 23
parentSlug: discussions
dependsOn:
  - problem-grilling-visibility
  - the-inbox-and-the-sidebar-say-that-a-grilling-needs-you
  - a-grilling-shows-which-steps-it-changed
title: Show what a grilling found and needs
summary: A message when it needs you, and a clear result above the page.
updatedAt: 2026-12-28T12:03:15.934Z
---

Solves [Grilling results are easy to miss](page:problem-grilling-visibility).

## Decision

- [The inbox and the sidebar say that a grilling needs you](/initiatives/software-atelier/views/decisions#record-the-inbox-and-the-sidebar-say-that-a-grilling-needs-you)
- [A grilling shows which steps it changed](/initiatives/software-atelier/views/decisions#record-a-grilling-shows-which-steps-it-changed)

The work is not planned yet. How the box on the page looks is still my proposal. Comment on it if you want it differently.

## Proposal

There are two moments, and each needs something else. The first is when you are somewhere else in Atelier, and the second is when you open the page.

### 1. You are somewhere else

The page has a mark in the sidebar until you answer. For the inbox, most of it exists already. If a step of a plan needs your answer, the inbox says **Waiting for you** and links the question. A round of a grilling does not do this, because its task counts as finished. It should use the same way:

| What happened | What the inbox says |
| --- | --- |
| A round asked you something | **Waiting for you:** the grilling of "Show the chain of each problem" asks one question. The question is a link |
| It passed | The grilling passed after 3 rounds. 4 steps changed |
| It stopped with something open | **Stopped:** 2 points are open after 5 rounds. The points are a link |
| A round ended, and the next one started | Nothing. Today, each round is a message, and the important one gets lost between them |

### 2. You open the page

The small line becomes a box above the text, which is never folded. It always has the same three parts. For the example of the problem:

> **Waiting for your answer** · round 3 of at most 5
>
> **Found:** five points, all corrected. *Show them*
>
> **Changed:** steps 4, 7, and 12
>
> **Next:** answer "What does an iteration keep of a shared page?" An agent then checks the plan again.

The four states differ in color and icon, not only in words:

| State | Next |
| --- | --- |
| **Being grilled** | Nothing to do. It says what the agent looks at now |
| **Waiting for your answer** | The questions, as links |
| **Stopped with open points** | The points, and **Grill again**. For a plan, also that you can execute it anyway |
| **Passed** | For a plan, **Execute** |

### What changed

Atelier compares the plan before and after each round, and saves which steps are different. The agent does not have to report it, so it cannot forget one. The numbers in the box lead to the steps, and these have the mark **Changed by the grilling** until you execute the plan or grill it again. For a page without steps, it is the sections, by their headings.

It does not show the old text next to the new one. The points say why something changed, and Git has the exact lines.

## Your answers

[[hyperagentic:question:q-grilling-elsewhere]]

[[hyperagentic:question:q-grilling-changes]]

## What this leaves out

- Grilling a whole phase. This is a single task without rounds, so it has no state that could be shown.
- Notifications outside of Atelier, for example from your desktop.
