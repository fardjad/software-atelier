---
slug: problem-lost-signals
type: note
phase: discover
order: 13
parentSlug: agentic-problems
title: Signals can get stuck or claimed twice
summary: Claiming a signal has no owner, expiry, or lock, and a batch can only
  finish as a whole.
updatedAt: 2026-12-26T17:16:56.881Z
---

## Status

Mostly fixed on 2026-12-26 in the working tree, not committed yet. Claims now expire after 30 minutes, an abandoned signal is offered again, and two listeners cannot claim the same signal. A batch can still only be completed as a whole, which is left for [Tracked tasks](page:solution-tracked-tasks). The description below is the behavior before the fix.

## The problem

When an agent picks up a signal, Atelier marks it as acknowledged and never checks on it again. If the agent crashes, the signal stays that way and no listener will receive it. The interface keeps showing it as in progress.

```mermaid
sequenceDiagram
    participant H as Human
    participant A as Atelier
    participant W as Agent
    H->>A: Send comment
    W->>A: listen
    A->>W: Signal, now acknowledged
    Note over W: Agent crashes
    W->>A: listen again
    Note over A: Only looks for pending signals
```

## What happens today

- A claim changes the status from pending to acknowledged. It does not record who claimed it or when the claim should expire (`src/application/atelier-service.ts:768`).
- Listeners look only for pending signals, so an abandoned one is never offered again. I found no command to put it back.
- Claiming reads the whole signal list and writes it back without a lock (`src/infrastructure/persistence/filesystem-workspace-repository.ts:1008`). Two listeners can claim the same signal. A signal sent during that write can be lost.
- One acknowledgment resolves every comment in a batch with the same summary (`src/application/atelier-service.ts:846`). If three of four comments are done, there is no way to say so.
