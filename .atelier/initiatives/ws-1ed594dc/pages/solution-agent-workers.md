---
slug: solution-agent-workers
type: note
phase: discuss
order: 26
parentSlug: agentic-solutions
dependsOn:
  - problem-expensive-context
  - solution-tracked-tasks
  - solution-operations
  - solution-capabilities
title: Built-in agent workers
summary: Let Atelier run agents itself, so a strong model can hand routine edits
  to a cheaper one.
updatedAt: 2026-12-26T17:10:01.215Z
---

Addresses [One session pays for everything](page:problem-expensive-context).

## Proposal

Atelier can run its own agents using the Pi agent toolkit. Each worker is configured outside the plan with a model, capabilities, tools, and limits. A strong model decides what should change and requests the edit. A smaller model, possibly running locally, makes it.

Pi stays optional. The CLI, workspace, and static export must work without it.

```mermaid
sequenceDiagram
    participant R as Reasoning agent
    participant A as Atelier
    participant E as Editing agent
    R->>A: Request "incorporate decision"
    A-->>R: Task reference
    A->>E: Decision, target pages, constraints
    Note over R: Continues with other work
    E->>A: Changed pages and checks
    A-->>R: Short result or conflict
```

The requesting agent can wait for the result or continue and receive it later. The worker gets the references it needs and not the whole conversation.

## Possible workers

| Worker | Capabilities | Session |
| --- | --- | --- |
| Architect | reason, grill, model | Kept for the initiative |
| Editor | author | New for each task |
| Researcher | research | New for each task |
| Reviewer | review | New, so the review is independent |
| Implementer | implement | One for each connected piece of work |
| Verifier | verify | Isolated where possible |

## Tradeoffs

This is the largest proposal. It makes Atelier responsible for running agents, model credentials, and failures that external tools handle today. An alternative is to stop at tracked tasks and let external agents claim them.

Handing over work also has a cost. Delegate only when the input is limited, the result can be checked separately, and the saving is likely to exceed the handover. Work that shares reasoning or edits the same files should stay together.

A worker waiting for another must not occupy the only available slot, and delegation needs a depth limit.

## How we would know it works

Compare the same set of signals with today's workflow. Count all tokens, including handovers and retries, and measure the cost per accepted result, the time taken, and the number of human corrections.
