---
slug: agents-plan
type: executable-plan
phase: plan
order: 5
dependsOn:
  - first-agents
  - solution-agent-controller
  - solution-agent-workers
  - solution-plan-routing
  - solution-agent-cost
  - dec-agentic-six-agents
  - dec-agentic-one-code-step
  - dec-agentic-plan-sharing
  - dec-agentic-routing
  - dec-agentic-instructions
  - dec-agentic-builtin-first
  - solution-output-guards
  - solution-session-policy
  - dec-agentic-output-guards
  - dec-agentic-session-policy
  - solution-agent-access
  - dec-agentic-accept-apply
  - dec-agentic-waiting-keeps-place
  - dec-agentic-review-stops
  - dec-agentic-no-model-waits
  - dec-agentic-self-dev
  - dec-agentic-step-checks
  - dec-agentic-daily-limit
  - dec-agentic-reply-agent
  - dec-agentic-key-scope
title: "Plan: first built-in agents"
summary: Six agents that work in Atelier, with a model you choose for each.
updatedAt: 2026-12-27T02:21:22.112Z
---

## Outcome

You start the agents with one command. You comment on three pages, and the editor changes them with a small model while you watch. You answer a question, and the architect records the decision with a strong model.

You execute a plan. The implementer does one step, and the agent of the next step gets a short result and continues from there. You redirect one instance in its console, stop another, and see what each of them cost.

This plan implements [First built-in agents](page:first-agents). The design is on [Agent controller](page:solution-agent-controller), [Built-in agents](page:solution-agent-workers), [Plan steps with a capability](page:solution-plan-routing), [Agent cost and caching](page:solution-agent-cost), [Context reuse and resets](page:solution-session-policy), and [Model access and connections](page:solution-agent-access).

## The design comes first

The screens exist with simulated agents. Open **Agents** in the sidebar, try them, and comment on them. The other steps start when you agree with the design.

## How to review

The steps, constraints, and checks are listed below. You can put a step on hold, and it is skipped. Comment on anything you want to change. Nothing is built until you choose **Execute Actionable**.

The five steps after the design are useful without built-in agents, because your own agent also benefits from capabilities, dependencies, and the overview. You can try the first built-in agent after step 15. By then it has a console, a stop button, a cost limit, and protection for `.env` files.

Four things are part of what you approve:

- Each finished step is committed separately, and nothing is pushed.
- Tests use a simulated model. The agent asks you before it uses a real one. Only the comparison at the end needs it.
- The `atelier` program starts with other options of Bun, so it no longer loads `.env` files or the `bunfig.toml` of your project.
- Pi becomes a dependency of Atelier. In a test, it made a standalone program about 13 MB larger.

## Documentation affected

- `SKILL.md`: capabilities, the plan overview, and step results
- `docs/user/reference/cli.md`: the controller and the new commands
- `docs/user/explanation/architecture.md`: agents, routing, the controller, and its risks
- `docs/user/how-to/extend-atelier.md`: how a Playbook or extension defines an agent, and how an extension supplies a key
- `references/plan-report-contract.md`: which rules only apply to an agent that got the whole plan
- A new guide for setting up and running agents
