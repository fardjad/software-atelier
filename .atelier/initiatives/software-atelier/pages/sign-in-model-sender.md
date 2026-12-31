---
slug: sign-in-model-sender
type: domain-entity
phase: model
order: 44
parentSlug: sign-in-model
dependsOn:
  - solution-sign-in
  - sign-in-model
title: Senders and names
summary: Who waiting work comes from, when it waits, and which models record who
  did something.
updatedAt: 2026-12-31T10:17:50.700Z
---

Part of [keys, people, and permissions](page:sign-in-model). It covers who work comes from, and the names that Atelier saves. Your choices are in [How you and the CLI sign in](page:solution-sign-in).

## Schema

```ts
interface ActorRef { actorId: ActorId; name: string; kind: ActorKind; role?: RoleId; keyId: KeyId; says?: string }
// says: the name a command gave with --agent. Not checked.

interface Task { /* today's fields */ sender?: ActorRef[]; beforeLogin?: true; waitsForSenderSince?: Time }
```

`sender` has more than one entry when an agent sends work while it works on a task: the agent and the task's sender both have to be allowed. A command says which task it works on with `--task <id>` or `ATELIER_TASK`, which the controller sets for built-in agents. `serve` accepts any open task, because naming one only adds a sender that also has to be allowed. No claim is checked, since a built-in agent's claim belongs to the controller.

`asNewTask` in `model/signals/tasks.ts` copies a fixed list of fields, and what a client posts goes through it. It must keep dropping `sender` and `beforeLogin`, or a client could name another sender. `serve` sets them after it: `sender` from the key, for new work and for work that somebody sends again, which also loses `beforeLogin`. Only a follow-up that Atelier creates takes both from the task that it follows. `storedSignal` keeps both when it saves.

## When a task waits

```mermaid
stateDiagram-v2
  state "Queued" as Q
  state "Waiting for a sender" as W
  state "Claimed" as C
  [*] --> Q: sent by somebody who may send work
  [*] --> W: sent by somebody who may not
  Q --> C: an agent takes it, after the sender check
  Q --> W: the check fails
  C --> Q: the claim runs out
  W --> Q: somebody who may send work sends it
  W --> [*]: cancelled
  C --> [*]: finished
```

The check runs in one place, when a task is claimed (`claim-tasks.ts`). It fails if a sender lost `send-work` there, their access ended, somebody ended their key, the key is unknown, or the signing key changed. A key that only ran out or was logged out does not fail it. A task with no sender and no `beforeLogin` mark waits. Waiting for a sender is not a new task status: the status stays `ready`, `waitsForSenderSince` marks it (`waitingSince` exists and means waiting for a record), and claiming skips it until somebody sends it again. The status `waiting` keeps its meaning, a task that awaits a record.

## Where the sender comes from

| Work | Sender |
| --- | --- |
| A comment, answer, or button of yours | You |
| A follow-up that Atelier creates: next grilling round, review findings, next step of a series | Sender of the work it follows |
| Work an agent sends while on a task | The agent and the task's sender |
| Work an agent sends without saying a task | The agent alone |
| A message or answer typed in the console of a built-in agent | The admin whose console connection typed into that instance, which `serve` relays. An answer is also saved as said by that admin |
| A follow-up of work from before the login | Marked `beforeLogin`, like that work |

The places that create follow-ups today are `finish-tasks/settlement.ts`, `answer-question.ts`, `plans/send-steps.ts`, `chains/close-gap.ts`, and the grilling operations. When an action of a person starts them, such as an answer or a button, the sender is that person. Otherwise `serve` finds the task that they follow by its origin and the claim that the caller holds, so a client cannot name somebody else's. A task that follows a whole series takes the sender of the task that finished last.

## Names on what is saved

Every record of who did something takes one optional `ActorRef`, filled by `serve` from the key and never from the request body.

| Model | Field |
| --- | --- |
| Comment | `actor` |
| Decision | `proposedBy`, and `by` on each approval and rejection, also on the approval of a replacement (`replacement.by` already lists decisions) |
| Question answer | `by` |
| Question | `askedBy` |
| Task | `sender`, `claimedBy`, and `finishedBy` |
| Plan step, review round, grilling, iteration, reconcile, measure | who did it |
| Pages, records, initiatives | `createdBy`, `updatedBy` |
| Usage entry of a built-in agent | `actor`: the role and its controller key. The work of an external agent is in `finishedBy` of its task, because it reports no cost |
| Allowed extensions | `allowedBy`, in the key registry |
| Imported agent inputs, once they exist | `importedBy` |

Since the fields are optional, they need no new data version. An older Atelier that saves the data again drops them.

A local activity log gets one line for each change: `{ actor, action, at }`. The web app also shows who works on a plan step, and who is connected (live presence, from authenticated WebSockets).

## External agents

```ts
interface ExternalAgent { /* today's fields */ owner: ActorId; shared: boolean }  // identity: owner, id, initiativeId
```

`owner` comes from the key of the listener. `shared` comes from `listen --shared` and is false without it. A change by the owner in the web app holds when the listener repeats its old command, as a changed name does today.

A task may go to an external agent only if every person in its sender is the owner, or the agent is shared. Admins are no exception. Roles in a sender do not count for this, and a sender with no person passes for no private agent. A task that nobody chose an agent for goes only to an agent whose owner is every person in its sender. The check runs when the agent is chosen and again when the task is claimed. An answer to the agent's own question goes straight back only if its sender passes the same check; otherwise the task waits until the owner sends it. `chosenAgent`, `task.agent`, thread affinity, claims, `agent` of a comment, and `agent` and `freshAgent` of a grilling store owner and id, not the id alone (`route-tasks/routing.ts`, `claim-tasks.ts`). Thread affinity applies only to agents of the sender. Agents saved before the upgrade are forgotten, and a task chosen for one waits. Choosing another agent for the task of a grilling also changes the grilling, so its next round does not wait again. The origin of a task (`TaskOriginHandler`) gets a hook for this, which counts as a save of Core like `saveResult`.

## Invariants

1. A sender is never taken from what a client says about itself.
2. A task never runs for a sender who may not send work at the time it is claimed.
3. The mark `beforeLogin` is set during the upgrade, and copied only to follow-ups of marked work. For a private agent, such work counts as sent by the person whom the printed link signs in.
