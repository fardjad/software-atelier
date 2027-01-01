---
slug: solution-impact-pages
type: note
phase: discuss
order: 100
dependsOn:
  - problem-impact-without-a-problem
  - impact-is-the-fifth-phase
  - you-say-if-a-chain-needs-an-impact-page
  - core-counts-no-impact
  - you-can-archive-and-unarchive
  - deleting-a-page-deletes-its-decisions
title: Impact as a page of each chain
summary: Each chain gets a page with its goals, which an agent measures with
  your prompts. You archive the chain when they are met, or with a reason, and
  you can bring it back.
updatedAt: 2027-01-01T17:28:59.697Z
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

Solves [Impact does not belong to a problem](page:problem-impact-without-a-problem). The idea is yours, from 1 January 2027. This page says how it could work.

## The idea

Impact is no screen of Core any more. It is a page of the embedded Playbook that belongs to a chain, like its discussion. It says what should get better, how to find that out, and what came of it. When every goal is met, you archive the chain. If not, you can archive it with a reason. You can always bring it back.

```mermaid
flowchart LR
  P[Problem] --> D[Discussion and decision] --> W[Plan and work] --> I[Impact page]
  I -->|Update| A[An agent runs the prompt of each measure]
  A -->|structured result| I
  I --> Q{All goals met?}
  Q -->|yes| X[Archive]
  Q -->|no| F[Archive with a reason]
  X --> N[Iteration]
  F --> N
  N -->|Unarchive| P
```

## The impact page

It is in a fifth phase, **Impact**, which comes after Plan ([Impact is the fifth phase](/initiatives/software-atelier/views/decisions#record-impact-is-the-fifth-phase)). It is a page of a new type, `impact`, with the slug of the problem in `dependsOn`. It can belong to several problems, like a discussion. Its text says what you expect, and below it are its measures. For the problem with the flashing screen, it could look like this:

| Measure | Goal | Last result | State |
| --- | --- | --- | --- |
| Diagrams that are drawn again when something else changes | at most 0 | 0 of 2, on 1 January | Met |
| Size of an update of a tab | at most 10 KB | 3 KB, on 1 January | Met |
| Comments that the screen moves | at most 0 in two weeks | not measured | Open |

Each measure is a record with these parts:

| Part | Example |
| --- | --- |
| Name | Size of an update of a tab |
| Goal | `at most`, `10`, `KB`. Or a text, if it is no number |
| Prompt | "Start the server on a copy of the workspace, save one glossary term, and give the compressed size of the answer that a tab gets." |
| Agent | Auto, or one that you choose, for example because it has the tools |
| Results | Each with its time, value, evidence, and who measured it. Earlier ones stay, so that you see a trend |

## How an update works

1. You press **Update** on the page, or on one measure. Atelier also does it by itself after the last step of its chain is done.
2. Each measure becomes a task. The agent gets your prompt, and after it from Atelier the form of the answer. It can use all tools that it has, such as MCP servers or a shell.
3. The agent saves the result with the operation `record-result`:

   ```json
   { "measure": "update-size", "value": 3, "unit": "KB", "evidence": "2,994 bytes with gzip" }
   ```

4. Atelier checks the form, and refuses a text where a number belongs or another unit. If the goal is a number, Atelier compares it and says if it is met. If it is a text, the agent says so, with a reason.
5. If an agent cannot measure something, it says why. The result before stays, and the measure shows that the last try failed.

You can also enter a result by hand, and a measure needs no prompt.

**Prompts are instructions for agents**, and they can arrive with a `git pull`. An update therefore runs only if somebody with the permission to send work starts it or executed the plan. A prompt gives an agent no more permissions than its role has.

## Archive and unarchive

There is no step between work and archive. A chain is archived, or it is not.

| What you archive | What happens |
| --- | --- |
| Chains whose work is done and whose goals are met | **Archive** asks nothing more |
| A chain in which something is missing | Atelier lists what: goals that are not met or not measured, no impact page and nobody said that it needs none, open steps, open questions, drifted pages. It needs a reason |
| Several chains at once | Each chain in which something is missing needs a reason of its own, and nothing is archived before all have one. The others need none |

**Example:** you archive three chains together. Two have met their goals. The third still has a measure at 5 complaints instead of 0. The dialog asks for one reason, next to the third: "The customer left, so nobody can measure it."

- **The reason is your decision**, like accepting one: you write it in the dialog, or an agent quotes your words. An agent cannot archive an unfinished chain by itself. It can say that a chain needs no impact page, as it can with the model today. Then nothing is missing, and the chain shows who said it.
- **The reason belongs to what is archived.** The iteration shows it on the impact page, or at the chain if there is none.
- **Steps that are not done** go into the iteration with the chain, and it says that they were not done. If an agent works on one, it has to finish first, or you cancel it.
- **An iteration** is what you archived together. It keeps the impact pages with their measures, prompts, and all results.
- **Open questions and proposed decisions** of an archived chain do not wait for you any more. They are in the iteration, and wait again if you unarchive the chain.

**Unarchive** is as easy to reach. It is in the iteration, at each chain and each page without a chain, and for the whole iteration:

- The pages come back into their phases, and the measures with all their results to the impact page.
- **The plan does not come back.** It stays in the iteration with its steps, and the pages link to it as their earlier plan. The plan that you have now does not change.
- **If you change nothing**, the finished steps still count, so you can archive the chain again without a new plan.
- **If you change a page**, the chain asks for new steps, or that somebody says that none are needed. Whoever writes them gets the earlier plan: what was done, with the results, and what was not done. So the new plan only has what is still to do.
- The reason is removed, because it is only for what is archived. If you archive the chain again, Atelier asks again if something is still missing.
- The rest of the iteration stays as it is. If nothing is left in it, not even an earlier plan, it goes away.
- If a new page has taken the same slug, Atelier says so and changes nothing.

## Delete, if it was a bad idea

Archive is for work that you want to remember. Delete is for an idea that you want to be rid of, and then its decisions go too ([Deleting a page deletes its decisions](/initiatives/software-atelier/views/decisions#record-deleting-a-page-deletes-its-decisions)).

**Today**, only the page is deleted. Its decisions stay accepted, so agents still follow them, and `atelier validate` warns that no page links to them.

**Example:** you write the page "Retry without charging twice" and accept two decisions on it. Then you see that it is a bad idea, and delete the page.

| Decision | Who else uses it | What happens |
| --- | --- | --- |
| One key per payment | Nobody | Deleted with the page |
| Keys expire after a day | A second discussion, "Sessions", also uses it | Stays accepted, and is not marked. Only if you delete "Sessions" later too, it goes |
| The sidebar shows payments first | Nobody, but it is about another problem, and the page only mentions it | Stays |
| Retry three times | No page, but the decision "Wait longer after each retry" depends on it | Marked as removed |

- **Removed** is for a decision that cannot be deleted without breaking something that points to it. It stays readable, so that its links work, but it does not apply any more, and agents do not follow it. Atelier warns about decisions and steps that still build on it. When nothing points to it any more, you can delete it.
- **Before anything is deleted**, the dialog lists the decisions that are deleted, marked as removed, or stay, with the reason. It also offers **Archive instead**.
- **If a decision had replaced an older one**, the older one applies again. The dialog names it.
- **Questions, measures, and open steps of the plan** that only belong to the page go as well. If there is finished work for it, the dialog recommends Archive, because the code then still follows those decisions.
- **If you delete a problem**, you choose between the page alone and its whole chain. Pages that another chain needs stay, and the dialog lists them.
- **An agent needs your words** to delete a page if an accepted decision goes with it.
- **If you archive**, nothing of this happens. The decisions stay and still apply, also after the pages left their phases.

There is no way back after Delete, apart from Git.

## What goes away

- In Core: the entry **Atelier Impact** in the sidebar, `impact get`, its route, and the screens `impactView` and `impactBadge` that a Playbook can bring. A Playbook does not have to bring three screens any more, but two.
- In Hyperagentic: `measures` in the plan, the one `assessment` for everything, and the screen with all measures. The view **Chains** shows for each problem how many of its goals are met.
- In Core, **Close iteration** is now **Archive**, and **Unarchive** is new. `atelier iteration close` is now `atelier page archive`, and there are `atelier page unarchive` and `atelier iteration unarchive`.
- The build report stays. It says whether the plan was carried out, and the impact page says whether that helped.

## Decided

- [Impact is the fifth phase](/initiatives/software-atelier/views/decisions#record-impact-is-the-fifth-phase)
- [You say if a chain needs an impact page](/initiatives/software-atelier/views/decisions#record-you-say-if-a-chain-needs-an-impact-page)
- [Core counts nothing for Impact](/initiatives/software-atelier/views/decisions#record-core-counts-no-impact)

Also accepted are [Impact is a page of a chain](/initiatives/software-atelier/views/decisions#record-impact-belongs-to-a-chain) and [You can archive and unarchive](/initiatives/software-atelier/views/decisions#record-you-can-archive-and-unarchive).

## Decisions that change

These do not hold as they were. You approved the changes of the others on 1 January 2027, in the question [May these eleven accepted decisions change as listed?](/initiatives/software-atelier/views/questions#record-q-impact-change-decisions), and the others with the decisions of this page. All are changed now:

| Decision | What changes |
| --- | --- |
| [Core owns Atelier Impact, and Hyperagentic adds to it](/initiatives/software-atelier/views/decisions#record-atelier-impact-is-a-core-term-that-hyperagentic-adds-to) | Replaced |
| [Measures come from workspace data](/initiatives/software-atelier/views/decisions#record-measures-come-from-workspace-data) | Replaced by [Core counts nothing for Impact](/initiatives/software-atelier/views/decisions#record-core-counts-no-impact) |
| [Playbooks bring their own screens](/initiatives/software-atelier/views/decisions#record-playbooks-bring-their-own-views) | Two screens instead of three |
| [Closing an iteration archives settled pages](/initiatives/software-atelier/views/decisions#record-closing-an-iteration-archives-settled-pages) | You archive chains, also unfinished ones with a reason, and you can unarchive them |
| [You choose the pages of an iteration](/initiatives/software-atelier/views/decisions#record-you-choose-the-pages-of-an-iteration), and [you can archive a page without a chain](/initiatives/software-atelier/views/decisions#record-you-can-archive-a-page-without-a-chain) | The same choice, in the dialog of Archive, and also with unfinished chains. `--add` goes, because you name pages directly |
| [Playbooks define what the archive keeps](/initiatives/software-atelier/views/decisions#record-playbooks-define-what-the-archive-keeps) | `onArchive` and `onUnarchive` instead of `onCloseIteration` |
| [Commands start with the thing](/initiatives/software-atelier/views/decisions#record-commands-start-with-the-thing) | Only its example `iteration close` |
| [The embedded Playbook has an area for each thing](/initiatives/software-atelier/views/decisions#record-the-playbook-has-four-areas) | It has an area for each thing that it works with, now also `impact` and `tests`. You approved this in [May the decision about the four areas of the embedded Playbook change?](/initiatives/software-atelier/views/questions#record-q-impact-playbook-areas) |
| [Models record actor identity](/initiatives/software-atelier/views/decisions#record-models-record-actor-identity) | Its list names measures and their results, and not the assessment. You approved this in [May I correct one outdated word in an older decision?](/initiatives/software-atelier/views/questions#record-q-impact-actor-decision) |
| [Validation finds broken links](/initiatives/software-atelier/views/decisions#record-validation-finds-broken-links), and [Replaced decisions have their own status](/initiatives/software-atelier/views/decisions#record-replaced-decisions-have-their-own-status) | A decision can also be removed |
| [A finished plan settles only the pages it names](/initiatives/software-atelier/views/decisions#record-a-finished-plan-settles-only-the-pages-it-names), and [The chain of a problem is visible in three places](/initiatives/software-atelier/views/decisions#record-the-chain-of-a-problem-is-visible-in-three-places) | Finished steps are not enough for a finished chain |
| [Current work comes first](/initiatives/software-atelier/views/decisions#record-current-work-comes-first), [Playbooks define their own phases](/initiatives/software-atelier/views/decisions#record-playbooks-define-their-own-phases), and [Search includes archived iterations](/initiatives/software-atelier/views/decisions#record-search-includes-archived-iterations) | They mention the screen Atelier Impact |

[Delivery cost and outcome measures](page:solution-delivery-cost-and-outcomes) built on the old screen. Its idea of connecting a service once still fits: its readings would become results of measures on impact pages. That page says so now.

## What happens to the data of today

As you said on 1 January 2027: an iteration gets an impact page only if its impact was recorded. Otherwise it says that no impact is defined, and nobody makes one up afterwards.

| Iteration | Problem that gets the impact page | What was recorded |
| --- | --- | --- |
| 1 | `01c-iteration-lifecycle-and-status-problem` | 2 measures, in its summary. Four older results, one of them missed, belong to no problem and stay in the iteration as a text. A review found three of them on 1 January 2027, only in the history of Git |
| 2 | `discover-problem-brief-current-reality-07dp` | 3 measures, in its summary |
| 3 | `01-core-vs-playbook-problem` | 4 measures with results |
| 4 | `problem-expensive-context`, and the three other problems that the same plans solved | 6 measures with results, from the two build reports. One goal was not met: 40% less cost, with $0.46 instead of $0.29. A review found the other five on 1 January 2027, three of them only in the history of Git |
| 6 | `problem-visible-chain` | 1 measure with a result. The other two chains have none |
| 10 | `problem-old-release` | That 0.3.0 was published, in the build report |
| 11 | `problem-reload-misses-skill` | 480 of 480 runs without a miss, in the build report. Its second measure has no result and is left out |
| 13 | `problem-code-and-domain` | 4 measures. The goals are in the history of Git, and the results in the build report |
| 14 | `problem-web-app-does-not-know-who-asks` | 4 measures with results |
| 15 | `problem-changes-make-the-screen-flash` | What was measured before and after, on its discussion page. No goal was recorded, so the page has the results as text, as you decided in [What should an old iteration show if it has results, but nobody wrote down a goal?](/initiatives/software-atelier/views/questions#record-q-impact-results-without-goal) |

The same applies to each other iteration in the list for which no goal can be found in its pages, its plan, or the history of Git. An old iteration can have a goal that was not met, such as iteration 4. It has no reason, and says that it was archived before reasons existed.

**No impact is defined** for iterations 5, 7, 8, 9, and 12:

- Iteration 5 has a number in its build report, 2,333 old words that became 0, but no problem that a page could belong to.
- Iterations 7, 8, and 9 recorded nothing.
- Iteration 12 has only the ids of two measures, without a result anywhere. The ids are removed.

Each new page says that it was written afterwards, and where its results are from. The build report in iteration 9 is about the release 0.3.0, and the one in iteration 7 repeats the one of iteration 6, so both are removed.

Other workspaces get instructions for an agent with the same rule.
