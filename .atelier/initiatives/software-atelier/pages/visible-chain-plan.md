---
slug: visible-chain-plan
type: executable-plan
phase: plan
order: 10
dependsOn:
  - solution-visible-chain
  - solution-settled-too-early
  - each-discussion-says-if-it-needs-a-model
  - a-decision-not-to-act-ends-the-chain
  - the-chain-of-a-problem-is-visible-in-three-places
  - you-can-archive-a-page-without-a-chain
  - a-page-depends-only-on-the-pages-it-names
  - the-architect-writes-small-steps
  - an-iteration-keeps-a-copy-of-a-shared-page
title: "Plan: show the chain of each problem"
summary: Fifteen small steps from the missing links to the first archived chain.
updatedAt: 2026-12-28T09:09:46.435Z
---

This plan carries out [Show the chain of each problem](page:solution-visible-chain). It also solves [Pages about open work count as settled](page:problem-settled-too-early), because a finished chain says which pages are settled.

## The order

1. First, Atelier saves the missing links, works out the state of each chain, and keeps the finished steps that a chain needs. You see nothing new yet, except that pages about open work are no longer settled, and a changed problem marks only its own discussion as drifted.
2. Then the chain appears in the three places that you chose: in a list, on each page, and in the sidebar.
3. After that, **Close iteration** works with whole chains and lets you add other pages, and the agents learn to keep the links up to date. A discussion or model that a second problem still needs stays, and [the iteration keeps a copy of it](/initiatives/software-atelier/views/decisions#record-an-iteration-keeps-a-copy-of-a-shared-page).
4. At the end, our own problems move into chains, and an agent without any earlier context reviews everything.

## What you have to do

- Before you choose **Execute**, the reviewed changes in `.atelier/` get a local commit of their own, without the fixes for the tests and extensions, as [you decided](/initiatives/software-atelier/views/decisions#record-commit-the-workspace-after-review). Ask an agent for this commit when the grilling of this page ended clear. One that stopped at its limit with open points is not clear: these points are corrected first, and then a new grilling has to end clear.
- While the step "Put our own problems into chains" runs, you get one question about all problems: which ones need a model, and which ones are finished because you decided not to act. The agent proposes an answer for each.
- Nothing is pushed or published. Executing the plan allows one local commit for each step.

## What it leaves out

The other problems. After this plan, each of them has its row in the list with its next action.
