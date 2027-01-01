---
slug: model-impact-pages
type: domain-model
phase: model
order: 100
dependsOn:
  - solution-impact-pages
  - impact-belongs-to-a-chain
  - you-can-archive-and-unarchive
  - deleting-a-page-deletes-its-decisions
title: Impact pages, measures, and the archive
summary: ""
updatedAt: 2027-01-01T14:07:08.728Z
createdBy:
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
updatedBy:
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
---

Follows from [Impact as a page of each chain](page:solution-impact-pages). It defines the records, the states, and the rules, and says where the code goes.

## Terms

| Term | Meaning |
| --- | --- |
| Impact page | A page in the phase Impact that says what should get better for one or more problems |
| Measure | One thing on an impact page that somebody can find out, with a goal |
| Goal | The result that you want: a number with a direction and a unit, or a text |
| Result | What a measure came to at one moment, with its evidence. Earlier ones stay |
| Update | Runs the prompts of the measures, and adds a result to each |
| Ready | A chain in which nothing is missing. It can be archived without a reason |
| Archive | To move chains and pages out of their phases into a new iteration |
| Unarchive | To bring a chain or a page back from its iteration, as it was |
| Reason | Why a chain was archived although something was missing. Only something archived has one |

*Atelier Impact* and *assessment* are no terms any more.

## Records

```mermaid
classDiagram
  direction LR
  class Problem { page }
  class Chain { needsModel; needsImpact }
  class ImpactPage { page }
  class Measure { name; goal; prompt; agent; notBefore; lastTry }
  class Result { at; by; value; met; evidence }
  Problem "1" -- "0..1" Chain
  Problem "1..*" <-- "*" ImpactPage : dependsOn
  ImpactPage "1" <-- "*" Measure : page
  Measure "1" *-- "*" Result : results
```

A measure is a record in `measures`:

```json
{
  "id": "update-size",
  "page": "impact-changes-in-place",
  "name": "Size of an update of a tab",
  "goal": { "kind": "number", "compare": "at-most", "value": 10, "unit": "KB" },
  "prompt": "Start the server on a copy of the workspace, save one term, and give the compressed size of the answer that a tab gets.",
  "notBefore": "2027-01-15",
  "results": [
    { "at": "2027-01-01T13:12:00Z", "by": { "name": "Claude Code" }, "value": 3, "unit": "KB", "evidence": "2,994 bytes with gzip" }
  ]
}
```

- `goal` is a number with `at-most` or `at-least`, or `{ "kind": "text", "text": "…" }`.
- `prompt`, `agent`, and `notBefore` can be missing. `notBefore` is for what needs time, such as "no complaints in two weeks". Without it, an update right after the work would find none, and call the goal met.
- `lastTry` is there only if the last update failed. It says when and why.
- `results` and `lastTry` are left out when Atelier looks for drift, as the progress of steps is. A new result changes nothing that somebody wrote.

The record of a chain in `chains` gets one field next to `needsModel`: `needsImpact`, whether the chain needs an impact page. It is missing as long as nobody said it, and an impact page for the problem answers it with yes.

An iteration keeps for each chain what it needs to bring it back:

| Field | What it has |
| --- | --- |
| `pages` | The pages that left, and copies of those that stayed |
| `steps` | The ids of the finished steps, which stay in the plan as archived, as today. Steps that were not done are here as a whole, and not in the plan, because Atelier counts each archived step of a plan as done |
| `measures` | The whole measures, with all results |
| `needsModel`, `needsImpact` | What the record of the chain said |
| `links` | Which remaining page depended on a page that left, or was below it. Archiving takes these links out, and unarchiving puts them back |
| `builtOn` | What each page was compared with for drift, so that an unarchived page is drifted only if it was before, or if something changed since |
| `grillings` | The grillings of its pages, which are deleted today |
| `missing`, `reason` | Only if something was missing: what, your reason, and your approval |

## When a goal is met

The state of a measure follows from its records, and nobody sets it:

| State | When |
| --- | --- |
| Not measured | No result counts yet |
| Waits | No result counts yet, and `notBefore` is in the future |
| Met, or not met | What the last result that counts says |

A result counts only if both are true:

- **It is from after the work.** It is not older than the last finished step of the chains of the page. You can measure before the work too. Such a result shows how it was, and never makes a chain ready.
- **It is for the goal of now.** If you change a number in a goal, Atelier compares the last result again. If you change the unit or a text, the measure needs a new result.

For a number, Atelier compares. For a text, whoever measured says if it is met, and why.

## The states of a chain

```mermaid
stateDiagram-v2
  [*] --> Open
  Open --> Ready: nothing is missing
  Ready --> Open: something changes, such as a drifted page
  Ready --> Archived: archive
  Open --> Archived: archive with a reason
  Archived --> Open: unarchive
```

After you unarchive a chain, Atelier works out again if it is open or ready. Nothing of that is saved.

Impact is the fifth part of a chain, and these gaps are new:

| Gap | Part | Comes before |
| --- | --- | --- |
| Nobody said if it needs an impact page | Impact | the steps of the plan |
| It needs one, and there is none, or none with a measure | Impact | the steps of the plan |
| A measure has no result that counts | Impact | the end |
| A goal is not met | Impact | the end |

The first two come before the steps, although the phase is the last one. So you say what should get better before somebody builds it, and you can still measure how it was. They stop no work.

The pages of a chain are settled if it is ready. They are aligned if only steps, results, or goals are missing, and otherwise open. A chain that you decided needs no work needs no impact page.

## An update

```mermaid
sequenceDiagram
  actor You
  participant Atelier
  participant Agent
  You->>Atelier: Update the page, or one measure
  Atelier->>Agent: One task for each measure, with its prompt and the form of the result
  Agent->>Agent: Uses its tools
  alt It has a result
    Agent->>Atelier: record-result with value and evidence
    Atelier->>Atelier: Checks the form, and compares with the goal
  else It cannot measure it
    Agent->>Atelier: record-result with the reason
  end
  Atelier->>You: The page shows the new state
```

- Without a chosen agent, the task goes to the role `editor`, as the button **Check measures** does today. It can have the researcher run commands.
- A measure that an agent works on already gets no second task. One without a prompt gets none at all, and the page asks you for its result.
- When the last step of a chain is done, Atelier starts an update of its impact pages. It is sent by whoever executed that step, and needs their permission to send work. Measures that wait are left out.
- If a task ends without a result, Atelier saves its summary as the failed try.

## Rules

Each of these gets a test:

1. Results are only added. Saving a measure as a record cannot change or remove one.
2. A result with another unit, or with a text for a number, is refused, and nothing is saved.
3. Archiving a chain that is not ready needs a reason and your approval: what you write in the dialog, a comment, an answer, or your words, as for a decision. An agent can archive ready chains.
4. If several chains are archived together, each one that is not ready needs its own reason. If one is missing, nothing is archived, and Atelier names all that need one.
5. A chain cannot be archived while an agent works on one of its steps or measures, or while an open step of another chain depends on one of its open steps. Atelier names the step.
6. Open steps of an archived chain leave the plan with it, unless another chain needs them. They never count as done.
7. The records of the measures leave their collection with the chain, and their ids stay taken, as those of decisions and steps do.
8. An impact page that another chain still needs stays, and the iteration gets a copy with the measures as they were.
9. Archiving a chain and unarchiving it again gives the same pages, steps, measures, and results as before. Only the reason is gone.
10. Unarchiving changes nothing if a page with the same slug, or a step or a measure with the same id, exists. Atelier names it.
11. If a page of the chain also belongs to another archived chain, it comes back, and the iteration of the other one keeps a copy. If the page never left, the one in the phase stays, and the copy goes away.
12. Unarchiving a chain that has a reason needs your approval too, because it takes back your decision.
13. An iteration without anything left in it is removed. The numbers of the others stay, and if it was the last one, the next one gets its number.
14. Core names neither impact nor measure. For Core, a group of pages is settled or needs a reason, and the Playbook says what is missing.

## What is deleted with a page

A record belongs to a page in one of these ways:

| Record | Belongs to a page if |
| --- | --- |
| Decision | The page names it in `dependsOn` or links to it, or the page is a problem that the decision names in `problems` |
| Question | The page shows it, or depends on it |
| Measure | It is on this impact page |
| Open step of the plan | It names the page in `carriesOut` |

These rules are about deleting, and get tests too:

1. A record is deleted with the last page that it belongs to. A page in an iteration counts as well, so a decision that an iteration has is never deleted this way.
2. A problem that a decision only names in `problems` does not keep it, if the deleted page was the last one that links to it. So you can delete a discussion, and its decisions go although the problem stays.
3. If something that remains still points to such a decision, for example another decision, a finished step, a question, or a comment, it gets the status `removed` instead of being deleted. It keeps its text and its approval, and gets `removal` with the time, who did it, and the title of the deleted page. The same applies to a question.
4. A removed decision counts as one that was replaced by nothing: it does not apply, no task brings it along, and it closes no gap of a chain. `validate` warns about what builds on it. It can be deleted when nothing points to it.
5. If a deleted or removed decision had replaced another one, that one loses its `replacement` and has the status from before. Its first approval still counts.
6. Everything is deleted or marked in one change, or nothing is.
7. Deleting an accepted decision needs the permission to decide, as today, and so does marking it as removed. Without it, the page is not deleted either.
8. Nothing is deleted while an agent works on one of the steps, measures, or pages.

Core asks the Playbook what goes with a page, with a new hook `onDeletePages`, and knows no decisions itself. The browser and the CLI ask for the same list first.

## Commands

| Command of `atelier hyperagentic` | What it does |
| --- | --- |
| `record upsert measures` | Saves the name, the goal, the prompt, and the agent of a measure |
| `update-impact` | Starts an update of a page, or of some of its measures |
| `record-result` | Adds a result, or says why there is none |

Archiving is a part of Core, for every Playbook:

| Command of `atelier` | What it does |
| --- | --- |
| `page archive [<slug>...] [--keep <slug>] [--summary <text>] [--reason <slug>=<text>]...` | Archives the chains of these pages, or everything that is ready without what `--keep` names. It replaces `iteration close`. Without a reason that is needed, it lists what is missing and changes nothing |
| `page unarchive <slug>...` | Brings the chains of these pages back, or pages without a chain |
| `iteration unarchive <id>` | Brings a whole iteration back |
| `page delete <slug> [--chain]` | Deletes a page, or its whole chain, with what only belongs to it. With `--preview`, it only lists that |

## Where the code goes

The embedded Playbook gets an area `impact` in `model/`, `application/`, and both parts of `infrastructure/`. The area has measures, goals, and results, and does not know chains: `chains` tells it since when a result counts. In Core, `application/workspace/close-iteration/` becomes `archive/`, and `unarchive/` is new next to it. A Playbook has one hook for each: `onArchive` instead of `onCloseIteration`, which gives what the iteration has to keep, and `onUnarchive`, which brings it back.

| Part | What happens |
| --- | --- |
| `src/model/workspace/impact.ts`, `application/workspace/read-impact/`, `web-ui/workspace/ImpactParts.tsx` | Go |
| `impact get`, its route, the address `/impact`, and `impact` in the snapshot | Go |
| `impactView`, `impactBadge`, and `onOpenImpact` for Playbooks, and the exports for the screen in `src/client.ts` | Go |
| `measures` in the plan, `assessment`, `record-measures/`, `AtelierImpactView.tsx` | Go |
| Page type `solution-measures` | Becomes `solution-direction`, because its measures move to the impact page |
| Iterations | Have whole steps and measures instead of ids. `artifacts.assessment` of old ones stays as a text, and the search still finds it |

Both data versions rise by one. The instructions for the upgrade follow one rule: if a result was recorded, its chain gets an impact page with it, also in an iteration. If none was, the chain has `needsImpact: false`, also in an iteration, and no text is made up. [The list for this initiative](page:solution-impact-pages) names each iteration. The upgrade also turns on the phase Impact in each initiative, because `enabledPhases` lists the phases that it shows. Iterations that do not list their chains can be unarchived page by page. What an older iteration did not keep, such as the links of other pages, does not come back, and Atelier says so first.
