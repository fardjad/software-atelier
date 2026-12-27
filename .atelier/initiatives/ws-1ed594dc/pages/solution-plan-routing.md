---
slug: solution-plan-routing
type: note
phase: discuss
order: 25
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-plan-capability
  - problem-plan-handoff
  - solution-capabilities
  - solution-tracked-tasks
  - dec-perm-one-agent-per-plan
  - dec-agentic-capabilities
  - dec-agentic-plan-sharing
  - dec-agentic-one-code-step
  - dec-agentic-review-stops
  - dec-agentic-step-checks
title: Plan steps with a capability
summary: Give each plan step one kind of work, its dependencies, and its own
  acceptance checks.
updatedAt: 2026-12-27T02:17:14.328Z
---

Addresses [Plans cannot be handed out](page:problem-plan-handoff).

## Proposal

Each plan step gets exactly one capability, a list of steps it depends on, and acceptance checks. Atelier turns the steps into [tracked tasks](page:solution-tracked-tasks) and offers each one when its dependencies are done. Signals and plans then use the same task system.

The plan does not name a model, provider, or agent. Changing which model handles `implement` does not change the plan.

Built-in agents share a plan. Each step goes to an agent with the capability of that step. If no active built-in agent has it, your own agent gets the step. If only your own agent is running, it handles the whole plan as it does today.

The capability decides who gets a step. It does not limit what that agent can do.

If a step fails, is stopped, or is put on hold, all steps after it in the chain are skipped with the reason and go back to Todo. If it waits for you, they wait too. When you try the step again, you can send the skipped ones as well.

The agent that does a step also runs its acceptance checks, fixes what fails, and reports the results.

If a review finds a problem, its step fails with the findings, and the steps after it do not start. One click sends the findings to the agent of the reviewed step. The review then runs again, and the plan continues if it passes.

When no task of an executed plan is unfinished any more, the editor gets one more task. It runs the checks of the plan and submits the build report. If you try steps again later, a new report replaces it.

Only one task that edits project files, such as code or `docs/`, runs at any moment, because agents share one project folder and files have no revision check. Research, reviews, and page edits can run next to it. Running checks needs the same place, because tests would otherwise run on half-finished code.

## What agents know about each other

You decided that every agent can see the plan, who is working on what, and what was done in the other steps. Agents see this in a token-efficient way and decide how much they need. This is a proposal for how to do that:

| Level | What the agent sees | When |
| --- | --- | --- |
| Overview | One line for each related or running step: its title, status, agent, and the files or pages it touches | Always, with the step it receives |
| Result | A short summary: what was done, what changed, and what the next agent should know | Included for the steps it directly depends on. For other steps, only when the agent asks |
| Details | The changes themselves, or the output of a check | Only when the agent asks, for one step or one file |

- The overview shows how large each result and its details are, so an agent can judge whether opening them is worth it.
- The instructions of each agent say when to look further, for example when its step touches a file that another step changed.
- The agent that finishes a step writes the summary, and its length is limited. Changed files and pages are listed by Atelier where it can detect them.
- The turns of an agent are never passed to another agent. You can still read them in the browser.
- An agent can ask for the overview again at any time, for example before it changes a shared file. Agents that you run yourself use the same commands.

## Example

```yaml
id: T3
title: Keep the task when a context is cleared
capability: implement
dependsOn: [T2]
acceptance:
  - The instance receives the original task and its sources again.
  - Clearing does not create a second task.
```

## Tradeoffs

One capability per step makes routing simple, but it can encourage plans that are split too finely. Split a step only when each part can be checked separately. What cannot be separated stays in one step.

Existing plans have no capability or dependencies. They need a visible default and must not be guessed at silently.

This page describes the format only. It does not contain a plan for this work.
