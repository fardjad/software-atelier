---
slug: grilling-loop
type: note
phase: discuss
order: 8
dependsOn:
  - you-can-choose-the-agent-for-a-task
  - artifact-and-record-and-grilling-are-terms
  - grilling-ends-when-a-fresh-agent-finds-nothing
  - a-plan-says-if-it-was-not-grilled
  - grilling-belongs-to-the-hyperagentic-playbook
  - the-grilling-loop-comes-before-the-new-names
title: The grilling loop
summary: How Grill becomes a loop that goes on until everything about a page is
  clear, and where that belongs.
updatedAt: 2026-12-27T22:04:37.547Z
---

**Grill** is a loop that goes on until everything about a page is clear. It works for any page, and a plan is the most important case. It is built, and this page describes how it works.

[[block:phase-questions]]

## What was missing

The glossary already described a loop: an agent questions you "until everything about it is decided". The instructions for agents (`references/grilling.md`) said it too. But Atelier did not support it:

| What the loop needs | Before |
| --- | --- |
| Start it from any page | Works. **Grill** is in the menu of each page and phase, and in some page templates. It sends a signal with the action `grill` |
| Continue after your answers | A task can wait for only one question (`waitsFor` in `src/application/signal-tasks.ts`). If a round has four, each answer becomes a task of its own, and nobody has the whole picture |
| Know what was already checked | Not saved. It is only in the context of the agent |
| Know when it is finished | The task is done after the first round |
| Notice that the page changed later | Nothing |

## How it works

1. You click **Grill** at the top of a page or in its menu, and a dialog asks how to do it. An agent can also start it because you asked for it.
2. The agent reads the page and everything that it links to, and compares it with the code. It looks for contradictions, gaps, wrong assumptions, a wrong order, and cases that nobody thought of.
3. What has only one right answer, it fixes on the page. For a real choice, it asks you a question with a recommendation.
4. It waits until you answered all questions of the round. Then it applies the answers and starts the next one, because an answer can open new questions.
5. When a round finds nothing, the reviewer, or the agent that you chose for it, reads the page for the first time, without any earlier context. If it finds something, there is another round. If not, the grilling is finished, and the page shows it: *Grilled on 27 December, 3 rounds, nothing open.*
6. If the text changes afterwards, the page says so, and you can start again. A plan also says it if it was never grilled. You can still execute it.

You can stop the loop at any time. The cost limit of the agent also applies to it.

### The dialog

The dialog has these options. **Grill** for a whole phase and the buttons of page templates still do one round.

| Option | Default | What it does |
| --- | --- | --- |
| Repeat until nothing is found | On | If it is off, Grill does one round, as today |
| At most … rounds | 5 | The loop stops there, even if something is still open. The page then says so: *Stopped after 5 rounds, 2 points open.* You can then grill it again |
| What to look at | Empty | A note for the agent, for example *only the upgrade steps* |
| Asks and corrects | Auto | The agent for the rounds. Auto takes the architect |
| Checks with fresh eyes | Auto | The agent for the check at the end. Auto takes the reviewer. If you choose the same external agent for both, it gives the check to a subagent |

A round only counts if the agent looked for something new. Waiting for your answers does not use one up.

Agents have the same options, in the operation `start-grilling`: `atelier operation run start-grilling --json '{"page":"...","maxRounds":5,"note":"...","agent":"...","freshAgent":"..."}'`.

**For a plan**, the agent checks more: whether each step can work with what the steps before it leave behind, whether its criteria can be tested, and whether every decision behind the plan is covered.

## Where it belongs

It belongs to the Hyperagentic Playbook. It was built before the plan [One language everywhere](page:one-language-plan).

| Part | Where | Why |
| --- | --- | --- |
| The action **Grill**, its button, and its instructions | Playbook | It is a way of working. It is already there |
| A record for each grilling, with the page, the rounds, what was found, and the questions | Playbook, as a new collection | Other collections, such as questions and the plan, are there too |
| The rules for the next round and the end | Playbook, as a source of tasks | Plan steps already work this way (`TaskSourceHandler`) |
| Extra checks for a plan | Playbook, in the message of each round | Only the Playbook knows what makes a plan good |
| Waiting for all answers of a round | Playbook | The record knows which questions belong to the round. After the last answer, the next round is sent as a new task. A task of any agent can also wait for several questions now, as you decided, but the grilling does not need it |
| A place for the dialog and for the status of a page | Core | Every Playbook can use them (`openDialog` and `pageStatus`) |
| Notice that the page changed | Core, unchanged | The record depends on the page. If the text changes, it drifts like everything else |

It stays one action with a dialog. A second one, such as Grill in a loop, would only raise the question which one to use.

## What it is not

- **A review step in a plan** checks work that is done. Grilling checks a text before the work starts.
- **The page template Tree Grilling** shows a topic as a tree that you can edit. It can show the state of a grilling later, but the loop does not need it.
