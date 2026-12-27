---
slug: solution-agent-cost
type: note
phase: discuss
order: 26.7
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-cost
  - problem-expensive-context
  - solution-agent-controller
  - dec-agentic-daily-limit
title: Agent cost and caching
summary: Track what each agent costs, set limits, and keep requests cheap by
  using provider caches well.
updatedAt: 2026-12-27T02:15:23.931Z
---

Addresses [One session pays for everything](page:problem-expensive-context). It covers the cost of agents that run in the [Agent controller](page:solution-agent-controller).

## What is decided

- Atelier tracks cost for each agent and in total.
- Atelier uses optimizations such as caching to reduce that cost.

The rest of this page is a proposal for how to do that.

## Tracking cost

The controller reports usage after every model request, including retries, summaries, and failed runs. Each entry has:

- Input, output, cache read, and cache write tokens
- The cost, and whether the provider reported it or it is an estimate from list prices
- The model, agent, instance, task, and initiative

One list of entries answers every question about totals, so the numbers for an agent and for the initiative always agree.

| Where | What you see |
| --- | --- |
| Console | Cost of the current task |
| Task | What it cost, including retries and scouts. Tasks in a group share one cost |
| Initiative | Total by agent, model, and period |

Usage stays on your machine with the other local data. Prices can be missing, for example for a local model. The cost is then shown as unknown, and tokens are still counted. With a subscription, the cost is an estimate and not what you pay.

External agents do not report usage to Atelier. Their tasks are shown as not measured, never as free.

You can set a limit for each agent. It applies to one task group, including the scouts it sent. At the limit, the agent finishes its current request, stops, and asks you. You can let it continue with a higher limit. The initiative can also have a limit for each day. When it is reached, running tasks finish, and no new one starts until you allow more or the next day begins.

A limit cannot work for a model without a known price, and the settings say so.

## Using the cache

Providers charge much less for the start of a request if it is the same as in a recent one. Pi already requests this caching. Atelier decides how often it works, because any change near the start makes the rest of the request more expensive.

- Put stable content first: Atelier instructions, the agent, then skills and tools. The task and page content come last.
- Keep times, IDs, and other changing values out of the stable part.
- Keep the model, tools, and instructions fixed until the context is cleared. Changed settings already apply only from the next task on.
- Give all instances of an agent the same start, so one can use what another one cached.
- Send page changes as additions at the end instead of rewriting earlier messages.

Show the share of input that came from the cache for each agent. A sudden drop usually means that something in the stable part changed.

Pi can also send small requests to keep a cache alive while an instance is idle. Those requests cost money, so they stay off between tasks until measurements show a benefit.

## Effect on reusing a context

A cache lasts for a limited time, often between five minutes and an hour. Continuing with a context soon after its last turn is cheap, and continuing it much later costs the full price for the whole history. [Context reuse and resets](page:solution-session-policy) should take that into account.

## Tradeoffs

Reported cost depends on price lists that can be out of date, so it can differ from the invoice. Limits are checked between requests, so one large request can go over the limit.

## How we would know it works

Compare the total for one day with the usage page of the provider. Then run two tasks in a row with the same agent, and check that the second one reads its instructions from the cache.
