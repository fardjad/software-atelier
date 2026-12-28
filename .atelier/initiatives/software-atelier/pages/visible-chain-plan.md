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
title: "Plan: show the chain of each problem"
summary: Nine steps from the missing links to the first archived chain.
updatedAt: 2026-12-28T05:52:34.187Z
---

This plan carries out [Show the chain of each problem](page:solution-visible-chain). It also solves [Pages about open work count as settled](page:problem-settled-too-early), because a finished chain says which pages are settled.

## The order

1. First, Atelier saves the missing links and works out the state of each chain. You see nothing new yet, except that pages about open work are no longer settled.
2. Then the chain appears in the three places that you chose: in a list, on each page, and in the sidebar.
3. After that, **Close iteration** works with whole chains, and the agents learn to keep the links up to date.
4. At the end, our own problems move into chains, and an agent without any earlier context reviews everything.

## What you have to do

- Before you execute it, you can click **Grill** above. The plan was not grilled yet.
- While the step "Put our own problems into chains" runs, you get one question: which problems need a model. The agent proposes an answer for each.
- Nothing is pushed or published. Executing the plan allows one local commit for each step.

## What it leaves out

The other problems. After this plan, each of them has its row in the list with its next action.
