---
slug: agentic-solutions
type: decision-log
phase: discuss
order: 20
dependsOn:
  - agentic-problems
  - dec-agentic-scope
  - dec-agentic-capabilities
  - dec-agentic-output-guards
title: Agentic execution solutions
summary: Seven separate proposals, the problems they address, and the choices
  needed before planning.
updatedAt: 2026-12-26T23:12:15.105Z
---

## Problems addressed

Each proposal below has its own page and its own decision record. All are accepted. Accepting a proposal settles its direction, and details on its page can still change. Four of the five problems are in scope now. Enforced limits for agents come later. Examples, test scenarios, and measurements are in [Examples and evaluation](page:agentic-evaluation).

| Proposal | Problem it addresses | Needs first | Hard to reverse |
| --- | --- | --- | --- |
| [Tracked tasks](page:solution-tracked-tasks) (built) | [Batch results](page:problem-batch-results), [plan handoff](page:problem-plan-handoff) | Nothing | Yes |
| [Shared operations](page:solution-operations) (built) | [Rebuilt steps](page:problem-low-level-operations) | Nothing | Yes |
| [Kinds of work and instructions](page:solution-capabilities) | Part of [unlimited agents](page:problem-no-permissions) | Nothing | No |
| [Plan steps with a capability](page:solution-plan-routing) | [Plan handoff](page:problem-plan-handoff) | Tracked tasks, capabilities | Yes |
| [Built-in agents](page:solution-agent-workers) | [Expensive sessions](page:problem-expensive-context) | Tracked tasks, shared operations, instructions | Yes |
| [Agent controller](page:solution-agent-controller) | How built-in agents run, and how you watch and configure them | Built-in agents | Yes |
| [Model access and connections](page:solution-agent-access) | How agents reach models, and how you manage them | Agent controller | Yes |
| [Agent cost and caching](page:solution-agent-cost) | [Expensive sessions](page:problem-expensive-context) | Agent controller | No |
| [Context reuse and resets](page:solution-session-policy) | [Expensive sessions](page:problem-expensive-context) | Built-in agents | No |
| [Large output handling](page:solution-output-guards) | [Expensive sessions](page:problem-expensive-context) | Built-in agents | No |

"Needs first" shows technical dependencies. Tracked tasks and the first two shared operations were built on 2026-12-26. The rest is in the plan for the [first built-in agents](page:agents-plan).

## Recommendation

Tracked tasks and shared operations came first, because everything else builds on them. The agent controller comes next, because agents are mainly a way to use different models. Instructions set the scope of each agent.

Agents run as instances, and you write to them in a console. Related tasks share a context, as you decided. Pi handles large output in its usual way. [Large output handling](page:solution-output-guards) describes an idea for later.

Record what the current workflow costs before the built-in agents replace any of it, because nobody has measured the expected saving.

## Limits that apply to every proposal

- The current `listen` and `ack` workflow keeps working for external agents.
- Core stays free of methodology. The embedded Playbook uses the same public API as any extension.
- The CLI remains the only interface for external agents. Built-in agents call the same operations through their controller. Operation definitions should not rule out MCP later.
- Plans never contain model names, providers, or agent names.
- Integrations with other systems belong to the agents. Atelier does not add its own connections to systems such as Jira or Confluence.
- No particular hardware or model provider is required.
