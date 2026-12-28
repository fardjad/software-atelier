---
slug: open-problems
type: problem-brief
phase: discover
order: 10
dependsOn:
  - instructions-set-the-scope-of-an-agent
  - atelier-shortens-large-outputs
title: What is left
summary: The open problems, each with its own page and discussion.
updatedAt: 2026-12-28T06:43:21.314Z
---

Each open problem has a page of its own. When there is a discussion, its link leads to the options and your decision. What is solved is in the iterations.

**Where we are:** you decided all of them on 2026-12-28. "The way from a problem to its solution is not visible" and "Pages about open work count as settled" are in [Plan: show the chain of each problem](page:visible-chain-plan). The others have no plan yet, except [Limit what an agent can change](page:solution-no-permissions), where nothing changes for now.

## Do first

| Problem | In short | Discussion |
| --- | --- | --- |
| [The way from a problem to its solution is not visible](page:problem-visible-chain) | You cannot see what belongs to a problem, or what is missing. | [Show the chain of each problem](page:solution-visible-chain) |
| [The published version is old](page:problem-old-release) | Version 0.2.0 on npm has the old names and commands. | [When to release version 0.3.0](page:solution-old-release) |
| [A crash can save half a change](page:problem-half-saved) | Changes that belong together are saved one file after the other. | [Save changes completely or not at all](page:solution-half-saved) |
| [Pages can keep an old decision](page:problem-old-decision) | If a decision changes while it is applied, some pages can keep the earlier version. | [Correct pages after a decision changed](page:solution-old-decision) |
| [Every agent can do everything](page:problem-no-permissions) | Only instructions keep an agent to its work. | [Limit what an agent can change](page:solution-no-permissions) |

## Smaller problems

| Problem | In short | Discussion |
| --- | --- | --- |
| [Pages about open work count as settled](page:problem-settled-too-early) | The state comes from the last plan, and not from what is still open. | [When a page is settled](page:solution-settled-too-early) |
| [A notice does not say what to do](page:problem-notice-without-help) | "No agent with the role editor is there" leaves you alone. | [Say what you can do when a task waits](page:solution-notice-without-help) |
| [Two reviews at the same time](page:problem-two-reviews) | Only the findings of the first review go back by themselves. | [Send the findings of several reviews](page:solution-two-reviews) |
| [A reload sometimes misses a new skill](page:problem-reload-misses-skill) | Seen in 2 of 36 reloads under heavy load. The cause is not known. | [Make a reload reliable](page:solution-reload-misses-skill) |
| [Lost comments are only visible on their page](page:problem-unanchored-only-in-page) | The badge Unanchored needs the page to be open. | [Find lost comments everywhere](page:solution-unanchored-only-in-page) |
| [Commands keep running on Windows](page:problem-windows-commands) | Atelier does not find commands that an agent left in the background. | [Support for agents on Windows](page:solution-windows-commands) |

## Cost of agents

| Problem | In short | Discussion |
| --- | --- | --- |
| [Large outputs fill the context](page:problem-large-outputs) | Up to 50 KB of each command output stay in the context of an agent. | [Shorter outputs for agents](page:solution-output-guards) |
| [A long task gets slow and expensive](page:problem-long-task-context) | The context of an agent grows during a long task. | [A fresh context during a long task](page:solution-long-task-context) |

## Without a discussion

- [Grilling results are easy to miss](page:problem-grilling-visibility). The agents look finished even when the grilling needs your answer.

- [Small jobs](page:small-jobs) need no decision and can be done at any time.
- [Not tested or measured yet](page:not-known-yet) lists what we do not know.
