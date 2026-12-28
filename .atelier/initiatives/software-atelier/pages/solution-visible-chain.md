---
slug: solution-visible-chain
type: note
phase: discuss
order: 10
parentSlug: discussions
dependsOn:
  - problem-visible-chain
  - a-finished-plan-settles-only-the-pages-it-names
  - pages-are-open-or-aligned-or-settled
  - you-choose-the-pages-of-an-iteration
  - each-plan-step-has-its-own-task
  - an-iteration-keeps-a-copy-of-a-shared-page
title: Show the chain of each problem
summary: From the problem to its discussion, its model, its steps in the plan,
  and the archive.
updatedAt: 2026-12-28T07:29:52.761Z
---

Solves [The way from a problem to its solution is not visible](page:problem-visible-chain).

[[hyperagentic:question:q-chain-where]]

[[hyperagentic:question:q-chain-model]]

[[hyperagentic:question:q-chain-no-work]]

## What you said

- Each problem in Discover needs a discussion, and at some point steps in the plan.
- A model or design between them is possible, but not always needed. Each discussion says if it needs one.
- If a part is missing, you want to see that: [in a list, on each page, and in the sidebar](/initiatives/software-atelier/views/decisions#record-the-chain-of-a-problem-is-visible-in-three-places).
- When all steps of a chain are done, the chain is done. You can then archive it, together with other finished chains.

## What you would see

This is the state of four real problems today, and one invented row that is finished:

| Problem | Discuss | Model | Plan | Next |
| --- | --- | --- | --- | --- |
| Pages about open work count as settled | Decided | **Not said yet** | Missing | **Say if it needs a model** |
| A crash can save half a change | **1 open question** | Not said yet | Missing | **Answer the question** |
| Every agent can do everything | **1 open question** | Not said yet | Missing | **Answer the question** |
| Pages can keep an old decision | **1 open question** | Not said yet | Missing | **Answer the question** |
| *Links to old pages are broken (invented)* | Decided | Not needed | 3 of 3 steps done | **Archive it** |

The last column is the important one. It names the first gap in the chain, and a click takes you there or gives the work to an agent.

## How it works

```mermaid
flowchart LR
  P[Problem] --> D[Discussion]
  D --> M[Model, if needed]
  D --> S[Steps in the plan]
  M --> S
  S --> A[Archive]
```

| Part | It belongs to the chain if | It is done if |
| --- | --- | --- |
| Problem | It is a page of the type problem brief. Other pages in Discover, such as Small jobs, have no chain | The page is there |
| Discussion | It names the problem in `dependsOn`. The decision log is not one, because it lists the decisions of all problems | It shows no open question, and at least one accepted decision names the problem. A link in the text is not enough, because a discussion also links to older decisions. **This link is new** |
| Model | It names the discussion in `dependsOn` | The discussion says that none is needed, or the page is there and not drifted. If the discussion [says nothing about it](/initiatives/software-atelier/views/decisions#record-each-discussion-says-if-it-needs-a-model), this is a gap |
| Steps | They name the problem as a page that they carry out. A review of these steps counts as well. What is already in an iteration does not count. **This link is new** | All of them are done, or the decision says that [there is no work](/initiatives/software-atelier/views/decisions#record-a-decision-not-to-act-ends-the-chain) |

- **Nobody sets the state.** Atelier works it out from the links, as it does for drift.
- **One step can solve several problems**, and one problem can have many steps.
- **A step without a problem is allowed**, for example a final review. A review still counts for each chain whose steps it checks. A step can also name another page that it carries out, such as a proposal.
- `atelier validate` warns if a step names a problem that does not exist.

## What it changes

- **Settled pages:** you decided that [a finished plan settles only the pages it names](/initiatives/software-atelier/views/decisions#record-a-finished-plan-settles-only-the-pages-it-names). With this proposal, the steps name the pages that they carry out, usually a problem, so the pages of a chain are settled when its own steps are done. They do not have to wait for the rest of the plan. The decision says so now.
- **Close iteration:** you choose chains and not single pages. A page that belongs to two chains stays until both are done, and [the iteration of the first one keeps a copy of it](/initiatives/software-atelier/views/decisions#record-an-iteration-keeps-a-copy-of-a-shared-page). [You can add a page without a chain](/initiatives/software-atelier/views/decisions#record-you-can-archive-a-page-without-a-chain) yourself. The finished steps of a chain move with it, also if the plan has other work left.
- **Drift:** a changed problem marks only its own chain, because [a page depends only on the pages it names](/initiatives/software-atelier/views/decisions#record-a-page-depends-only-on-the-pages-it-names).
- **Agents:** the architect names the problem in each step that it writes. An agent that gets a step can read the problem and the decision behind it.
- **Our own open problems:** their pages become problem briefs, and the list of all chains replaces the one in What is left.

## Does it need a model

I would say no. The tables above already say what a chain consists of and when it is done, and the glossary gets the new term.

## Continue

The work is planned in [Plan: show the chain of each problem](page:visible-chain-plan).

## Words

I suggest **chain** as the term in the glossary: "A problem with everything that belongs to it: its discussion, its model if it needs one, and its steps in the plan."
