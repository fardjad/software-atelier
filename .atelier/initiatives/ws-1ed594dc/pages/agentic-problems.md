---
slug: agentic-problems
type: problem-brief
phase: discover
order: 10
title: Agentic execution problems
summary: Six problems that limit agent work in Atelier today, checked against
  the code at 02a8e7f.
updatedAt: 2026-12-26T17:16:57.464Z
---

## Problem statement

Atelier hands a signal to one external agent and trusts that agent to do everything after that. It does not track the work in progress, does not detect conflicting edits, and has no notion of which agent should do what. This is workable with one agent and one signal at a time. It breaks down with long sessions, several agents, or a plan with many steps.

The problems below come from the [original handoff](page:agentic-capabilities-and-improvements). The handoff mixes problems with proposed fixes, so only the problems are here. The fixes are in [Agentic execution solutions](page:agentic-solutions).

## The six problems

| Problem | What goes wrong | Confidence |
| --- | --- | --- |
| [One session pays for everything](page:problem-expensive-context) | An expensive model does routine edits and carries every tool result | Plausible, not measured |
| [Agents rebuild the same steps](page:problem-low-level-operations) | Every agent assembles common work from small commands | Confirmed in code, cost not measured |
| [Signals can get stuck or claimed twice](page:problem-lost-signals) | A crashed agent leaves its signal claimed forever | Confirmed in code |
| [Edits can overwrite each other](page:problem-overwritten-edits) | The last writer wins, without a warning | Confirmed in code |
| [Every agent can do everything](page:problem-no-permissions) | Any caller can accept a decision or delete a page | Confirmed in code |
| [Plans cannot be handed out](page:problem-plan-handoff) | Plan steps do not record order or the kind of worker they need | Confirmed in code |

"Confirmed in code" means the code allows it. Stuck signals and overwritten edits were also reproduced and then fixed on 2026-12-26. Their pages describe what remains.

## Who is affected

The person reviewing work in Atelier sees a signal marked as being worked on when nobody is working on it. The agent spends tokens on steps that code could do. Anyone who runs two agents on one workspace risks losing edits.

## How the problems relate

```mermaid
flowchart LR
    A[Signals can get stuck] --> D[Unsafe to run several agents]
    B[Edits can overwrite each other] --> D
    C[Every agent can do everything] --> D
    D --> E[One session pays for everything]
    F[Agents rebuild the same steps] --> E
    D --> G[Plans cannot be handed out]
```

Handing routine work to a cheaper agent means running more than one agent, so the three problems on the left limit what can be done about the ones on the right.
