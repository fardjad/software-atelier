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
summary: The records for measures and their results, when a goal counts as met,
  the states of a chain, and the rules for archiving, unarchiving, and deleting.
updatedAt: 2027-01-01T17:12:06.167Z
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
| Measure result | What a measure came to at one moment, with its evidence. Earlier ones stay. This page says *result* for short, but the glossary has this name, because a result is already what came of a task |
| Update | Runs the prompts of the measures, and adds a result to each |
| Ready | A chain in which nothing is missing. It can be archived without a reason |
| Archive | To move chains and pages out of their phases into a new iteration |
| Unarchive | To bring a chain or a page back from its iteration, without its plan |
| Earlier plan | The plan of an iteration that carried out a page which came back. The page links to it |
| Reason | Why a chain was archived although something was missing. Only something archived has one |

*Atelier Impact* and *assessment* are no terms any more. This page is corrected where the work showed that something else is better.

## Records

```mermaid
classDiagram
  direction LR
  class Problem { page }
  class Chain { needsModel; needsImpact; needsImpactBy; noNewSteps; cameBackAt }
  class ImpactPage { page }
  class Measure { name; goal; prompt; agent; askedBy; notBefore; lastTry }
  class Result { at; by; goal; value; met; evidence }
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
    { "at": "2027-01-01T13:12:00Z", "by": { "name": "Claude Code" }, "goal": { "kind": "number", "compare": "at-most", "value": 10, "unit": "KB" }, "value": 3, "evidence": "2,994 bytes with gzip" }
  ]
}
```

- `goal` is a number with `at-most` or `at-least`, or `{ "kind": "text", "text": "…" }`.
- A result keeps the whole goal that it was for, which also says its unit. `met` is there only if the goal is a text, because Atelier compares numbers.
- Goals such as "less than 5", "none", or several conditions at once are texts.
- `askedBy` says who wrote the prompt and chose the agent. Only Atelier sets it, so that an update that starts by itself runs with the rights of these people.
- Only a page of the type `impact` can have measures.
- `prompt`, `agent`, and `notBefore` can be missing. `notBefore` is for what needs time, such as "no complaints in two weeks". Without it, an update right after the work would find none, and call the goal met.
- `lastTry` is there only if the last update failed. It says when and why.
- `results` and `lastTry` are left out when Atelier looks for drift, as the progress of steps is. A new result changes nothing that somebody wrote.
- For drift, an impact page builds on its measures. So a changed goal or prompt makes drifted what builds on the page. A new measure does not make its own page drifted. By its phase, it builds on Discover, and not on Plan: `phaseFlow` gets `discover` to `impact`. So a change of a plan page does not make it drifted.

The record of a chain in `chains` gets these fields next to `needsModel`:

- `needsImpact`: whether the chain needs an impact page. It is missing as long as nobody said it, and an impact page for the problem answers it with yes.
- `needsImpactBy`: who said so.
- `cameBackAt`: when the chain came back from an iteration.
- `noNewSteps`: that a change of a chain that came back needs no new steps, with the time, who said it, and what its pages said then. A later change opens the gap again.

An agent may say both by itself, as with the model, and the chain shows who said it ([your answer](/initiatives/software-atelier/views/questions#record-q-impact-who-waives)).

An iteration keeps what it needs to bring its chains back. Some of it is for each chain, and some once for the iteration, such as the plan. `links`, `builtOn`, and `reasons` belong to Core, because every Playbook needs them:

| Field | What it has |
| --- | --- |
| `pages` | The whole pages that left, and copies of those that stayed, also with their `dependsOn`, `parentSlug`, and `order`. Today, these three are not kept |
| `plan` | The title, intent, constraints, and checks of the plan, and the whole steps of these pages with their status and results. Steps that were not done are only here, because Atelier counts each archived step of a plan as done |
| `cameBack` | For each chain or single page that was unarchived, what it said then. If it is archived again, the entry moves to `earlier` of the later iteration. This is the link between a page and its earlier plan |
| `measures` | The whole measures, with all results |
| `needsModel`, `needsImpact` | What the record of the chain said |
| `links` | Which remaining page depended on a page that left, or was below it. Archiving takes these links out, and unarchiving puts them back |
| `builtOn` | What each page was compared with for drift, so that an unarchived page is drifted only if it was before, or if something changed since |
| `grillings` | The grillings of its pages, which are deleted today |
| `reasons` | Only if something was missing: for each chain what, your reason, and in `basis` where you decided it |

When a chain comes back, its entry in `chains` of the iteration goes, because Atelier ignores decisions and steps of a problem that an iteration lists. The list of its finished steps stays with the earlier plan.

## When a goal is met

The state of a measure follows from its records, and nobody sets it:

| State | When |
| --- | --- |
| Not measured | No result counts yet |
| Waits | No result counts yet, and `notBefore` is in the future |
| Met, or not met | What the last result that counts says |

A result counts only if all of this is true:

- **It is from after the work.** It is not older than the last finished step of the chains of the page. You can measure before the work too. Such a result shows how it was, and never makes a chain ready. A finished step without a time counts from when its iteration was closed. In a chain that came back, results that its iteration already had count for the steps of its earlier plan only if the chain was ready when it was archived.
- **It is for the goal of now.** If you change a number in a goal, Atelier compares the last result again. If you change the unit or a text, the measure needs a new result. So each result keeps the goal that it was for.
- **It is not too early.** It is not older than `notBefore`, also if you press **Update** before that or enter a result by hand.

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
- When the last step of a chain is done, Atelier starts an update of its impact pages. It is sent by whoever sent that step, and not by the agent that did it, because most agents may not send work. Without the permission to send work, nothing starts, and the page says that it waits for an update. Core gets a hook `afterTask` of a task origin for this, because `afterSeries` does not run if one external agent did every step. Measures that wait are left out. If somebody marks the last step as done by hand, no update starts either, and the page says that it waits for one.
- Nobody is told when `notBefore` has passed. From then on, the chain shows the measure as not measured, and the start page lists it with what waits for you.
- If a task ends without a result, Atelier saves its summary as the failed try.

## Rules

Each of these gets a test:

1. Results are only added. Saving a measure as a record cannot change or remove one.
2. A result with another unit, or with a text for a number, is refused, and nothing is saved.
3. Archiving a chain that is not ready needs a reason and your approval: what you write in the dialog, a comment, an answer, or your words, as for a decision. An agent can archive ready chains, also if an agent said that they need no impact page or no new steps. A page without a chain and without open steps, such as a note, needs no reason, as today. One that open steps still need, such as the page of a plan, needs a reason in the same way. Core hands over who it was, if they may decide, and what `--basis` says, and the Playbook checks it in `onArchive`, before anything is saved. The same applies to rule 14 and `onUnarchive`.
4. If several chains are archived together, each one that is not ready needs its own reason. If one is missing, nothing is archived, and Atelier names all that need one.
5. A chain cannot be archived while an agent works on one of its steps, measures, pages, or decisions, or while one of its pages is being grilled, or while an open step of another chain depends on one of its open steps. Atelier names what it is.
6. Open steps of an archived chain leave the plan with it, unless another chain needs them. They never count as done, and they do not come back. If only the page of the plan is archived, with a reason, the open steps of chains that stay remain in the plan.
7. The records of the measures leave their collection with the chain, and their ids stay taken, as those of decisions and steps do.
8. An impact page that another chain still needs stays, and the iteration gets a copy with the measures as they were.
9. Archiving a chain and unarchiving it again gives the same pages, measures, results, links, and drift as before, and does not change the current plan. The reason is gone, and the steps are in the earlier plan. A page that comes back does not make a newer plan, or anything else that stayed, drifted.
10. Unarchiving changes nothing if another page has the same slug, or another measure the same id. Atelier names it. A page that two chains share is not another page. A measure that somebody deleted on a page that stayed does not come back from the copy.
11. The finished steps of an earlier plan count for a chain as long as its pages say the same as when they came back. After that, the chain has the gap *Changed since its last plan*, in the part Plan. Any step of the current plan that names the chain closes it, or `noNewSteps`. A further change opens it again only after `noNewSteps`. Steps that were not done leave the chain with the gap *No steps in the plan yet*. For iterations that only list the ids and titles of their steps, these count as finished, because only finished ones were listed.
12. A task that plans the work of such a chain names the earlier plan, with the results of its steps and what was not done. Its step ids stay taken.
13. For a page that two chains share, the newest version counts, and no result is lost:
    - If the page never left, the one in the phase stays, and the copy goes away.
    - If it left with another chain, the version from that iteration comes back, and not the older copy. That iteration keeps a copy, and is marked as one that the page did not leave from any more.
    - If the other chain comes back later, its page is there already, and stays as it is.
    - Before a copy goes away, results that the remaining measure does not have are added to it.
14. Unarchiving a chain that has a reason needs your approval too, because it takes back your decision.
15. An iteration without anything left in it is removed. One that is the earlier plan of a page stays. The numbers of the others stay, and if the last one was removed, the next one gets its number.
16. Core names neither impact nor measure. For Core, a group of pages is settled or needs a reason, and the Playbook says what is missing.
17. The page of a plan that came back shows its earlier plan, and nobody can execute or change that. It never counts as the page of the current plan: no link or button for the current plan leads to it, and archiving it again moves no step of the current plan.
18. Open questions and proposed decisions that only belong to archived chains rest: they are not on the start page, not in the numbers of the sidebar, and no gap of another chain. The iteration shows them, and they wait again after unarchiving ([your answer](/initiatives/software-atelier/views/questions#record-q-impact-open-in-archive)).

## What is deleted with a page

A record belongs to a page in one of these ways:

| Record | Belongs to a page if |
| --- | --- |
| Decision | The page names it in `dependsOn`, or links to it and the decision names the problem of this page in `problems`, or the page is that problem |
| Question | The page shows it, or depends on it, or the grilling of the page asked it |
| Measure | It is on this impact page |
| Open step of the plan | It names the page in `carriesOut` |
| Grilling, and the record of the chain | They are about this page |

These rules are about deleting, and get tests too:

1. A record is deleted with the last page that it belongs to. A page in an iteration counts as well, so a decision that an iteration has is never deleted this way. As long as one such page remains, for example a second discussion that links to the decision, the decision is neither deleted nor marked as removed. Each link from a remaining page protects a decision, but a link alone never deletes one. An entry in `cameBack` is no page of an iteration in this sense.
2. A problem that a decision only names in `problems` does not keep it, if the deleted page was the last one that links to it, and was in the chain of that problem. So you can delete a discussion, and its decisions go although the problem stays. If you delete a whole chain, pages that another chain needs stay, and so does what belongs to them.
3. If something that remains still points to such a decision, for example another decision, a finished step, a question, or a comment, it gets the status `removed` instead of being deleted. It keeps its text and its approval, and gets `removal` with the time, who did it, and the title of the deleted page. The same applies to a question: it keeps its answer, and counts as settled for a step that waits for it, as a deleted one does today.
4. A removed decision counts as one that was replaced by nothing: it does not apply, no task brings it along, and it closes no gap of a chain. Somebody can read a removed question, and not change it. `validate` warns about what builds on it. It can be deleted when nothing points to it.
5. If a deleted or removed decision had replaced another one, its id goes out of `replacement.by` of that one. Only if no id and no `reason` is left there, the older decision has the status from before, and its first approval still counts. If the deleted decision was itself replaced, the older one stays replaced, by what replaced that one.
6. Everything is deleted or marked in one change, or nothing is.
7. Deleting an accepted decision needs the permission to decide, as today, and so does marking it as removed. An agent also has to say with `--basis` where the user decided it, as for archiving. Without that, the page is not deleted either.
8. Nothing is deleted while an agent works on one of the steps, measures, or pages.
9. Nothing is deleted if an open step that stays depends on an open step that would go. Atelier names both, as for archiving. Reviews that only check steps that go are deleted with them.
10. Finished steps stay in the plan, but lose the deleted page in `carriesOut`. So a new page with the same slug does not get their work. Decisions that stay lose it in `problems`, for the same reason. If a decision with `noWork` has no problem left, `noWork` goes too. Links of pages that stay to the deleted page go as well. Decisions of an archived chain keep its problem.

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
| `page archive [<slug>...] [--keep <slug>] [--summary <text>] [--reason <slug>=<text>]... [--basis <json>]` | Archives the chains of these pages, or everything that is ready without what `--keep` names. It replaces `iteration close`. Without a reason that is needed, it lists what is missing and changes nothing |
| `page unarchive <slug>... [--basis <json>]` | Brings the chains of these pages back, or pages without a chain |
| `iteration unarchive <id> [--basis <json>]` | Brings all pages of an iteration back |
| `page delete <slug>... [--chain] [--basis <json>] [--preview] [--if-revision <revision>]` | Deletes pages, or their whole chains, with what only belongs to them. With `--preview`, it only lists that, with a revision. With `--if-revision`, nothing is deleted if the list is another one by now |

Any page of a chain stands for the whole chain. The browser also asks for a preview before it unarchives. All four need the permission `write`. With a reason, to take one back, or if an accepted decision goes, they also need `decide`. `--basis` says where the user decided it, in the form that the Playbook knows, such as `{"kind":"quote","quote":"…"}`. Without it, an agent gets an error that explains this. In the browser, the dialog is enough.

## Where the code goes

The embedded Playbook gets an area `impact`, as you approved, in `model/`, `application/`, and both parts of `infrastructure/`. The area has measures, goals, and results, and does not know chains: `chains` tells it since when a result counts. In Core, `application/workspace/close-iteration/` becomes `archive/`, and `unarchive/` is new next to it. A Playbook has one hook for each: `onArchive` instead of `onCloseIteration`, which gives what the iteration has to keep, and `onUnarchive`, which brings it back. They are next to `checkRecordSave`, because they need code.

| Part | What happens |
| --- | --- |
| `src/model/workspace/impact.ts`, `application/workspace/read-impact/`, `web-ui/workspace/ImpactParts.tsx` | Go |
| `impact get`, its route, the address `/impact`, and `impact` in the snapshot | Go |
| `impactView`, `impactBadge`, and `onOpenImpact` for Playbooks, and the exports for the screen in `src/client.ts` | Go |
| `measures` in the plan, `assessment`, `record-measures/`, `AtelierImpactView.tsx` | Go |
| Page type `solution-measures` | Becomes `solution-direction`, because its measures move to the impact page |
| Iterations | Have whole steps and measures instead of ids. `artifacts.assessment` of old ones stays as a text, and the search still finds it. Search also finds measures, their goals, and their results, and a hit leads to their page |

Both data versions rise by one. The instructions for the upgrade follow one rule: if a result was recorded, its chain gets an impact page with it, also in an iteration. In an iteration without a result, no impact is defined, and no text is made up: its chains get `needsImpact: false`, and if it lists no chains, the UI says so because it has no impact page. In a chain that is not archived, nobody has decided that, so `needsImpact` stays missing, and measures of its plan without a result move to an impact page with their goals. An iteration also gets the steps of its pages that the plan still has, as its earlier plan. [The list for this initiative](page:solution-impact-pages) names each iteration. The upgrade also turns on the phase Impact in each initiative, because `enabledPhases` lists the phases that it shows. In a new initiative it is off at first, as Model is, and somebody adds it. Each iteration that gets an impact page also gets the phase in its `phaseSnapshots`, because the UI takes the phases of an iteration from there. Iterations that do not list their chains can be unarchived page by page. The upgrade adds what older iterations did not keep: the links between their pages from Git, and `needsModel`, which is true if the chain has a page in the phase Model. Without Git, the pages of a chain are linked in the order of the phases: discussions to the problem, and models to the discussions. Links that other pages had to them do not come back, and Atelier says so first.

Results that belong to no problem stay in their iteration as a text, with their measure, goal, and evidence. If there is no iteration for them, the instructions tell the agent to ask the user where they belong. The summary and the outcome of the current `assessment` go as a text onto the impact page of the plan that it is about, or into its iteration.

If a result was recorded, but no goal, the impact page has it as a text and has no measure, and it says that no goal was recorded. If that chain comes back, it has the gap that its impact page has no measure, and nobody made up a goal. A result that is taken over keeps the time and the author of its record. If that time is missing, or later than the closing of its iteration, because an earlier upgrade wrote it, the result gets the time of the closing. Without an author, it has none.

The fields of a measure from before:

| Before | Afterwards |
| --- | --- |
| `name` | `name` |
| `target` | `goal`: a number if it says one with a unit and a direction, and otherwise a text |
| `numericTarget`, `numericValue`, `unit` | The numbers and the unit of the goal and of the result. They come before what the texts say |
| `observed`, `evidence` | A result with its evidence |
| Status met or missed | `met` of the result. At risk becomes not met, and the evidence says that it was at risk |
| `timeframe` | `notBefore` if it names a date, and otherwise a sentence on the page |
| `baseline`, `dataSource`, `extractionTool` | Sentences on the page. Nobody makes a prompt out of them without the user |

The problem pages of iterations 1, 2, and 4 get the page type of a problem, so that they form a chain if they come back.
