---
slug: agentic-problems
type: problem-brief
phase: discover
order: 10
dependsOn:
  - dec-agentic-capabilities
title: Agentic execution problems
summary: Five problems that limit agent work in Atelier today.
updatedAt: 2026-12-26T22:18:48.207Z
---

## Problem statement

Atelier hands a signal to one external agent and trusts that agent to do everything after that. It has no notion of which agent should do what. This is workable with one agent and one signal at a time. It breaks down with long sessions, several agents, or a plan with many steps.

The problems below come from a handoff written by another agent. That document mixed problems with proposed fixes, so only the problems are here. The proposals are in [Agentic execution solutions](page:agentic-solutions).

## The five problems

Two of them are solved since 2026-12-26, and one is partly solved.

| Problem | What goes wrong | Status |
| --- | --- | --- |
| [One session pays for everything](page:problem-expensive-context) | An expensive model does routine edits and carries every tool result | Plausible, not measured |
| [Agents rebuild the same steps](page:problem-low-level-operations) | Every agent assembled common work from small commands | Solved by [shared operations](page:solution-operations) |
| [Batches cannot be partly completed](page:problem-batch-results) | Closing a signal closed all of its comments, finished or not | Solved by [tracked tasks](page:solution-tracked-tasks) |
| [Every agent can do everything](page:problem-no-permissions) | Any caller can delete a page or change a plan | Accepted for now. Instructions set the scope |
| [Plans cannot be handed out](page:problem-plan-handoff) | Plan steps do not record order or the kind of agent they need | Partly solved: each step has its own task |

"Confirmed in code" means the code allows it. Two more problems from the handoff, stuck signals and overwritten edits, are fixed and no longer listed. The architecture documentation in `docs/user/explanation/architecture.md` describes how they work now.

## Who is affected

The agent spends tokens on routine work that a cheaper model could do. Anyone who wants several agents to share the work has to coordinate them outside Atelier.

## How the problems relate

```mermaid
flowchart LR
    A[Batches cannot be partly completed] --> D[Hard to share work between agents]
    C[Every agent can do everything] --> D
    D --> E[One session pays for everything]
    F[Agents rebuild the same steps] --> E
    D --> G[Plans cannot be handed out]
```

Handing routine work to a cheaper agent means running more than one agent, so the problems on the left limit what can be done about the ones on the right. Tracked tasks and shared operations removed two of those limits.
