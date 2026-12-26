---
slug: agentic-solutions
type: decision-log
phase: discuss
order: 20
dependsOn:
  - agentic-problems
  - dec-agentic-scope
title: Agentic execution solutions
summary: Seven separate proposals, the problems they address, and the choices
  needed before planning.
updatedAt: 2026-12-26T19:30:34.679Z
---

## Problems addressed

Each proposal below has its own page and its own decision record. All are accepted except [Session reuse and resets](page:solution-session-policy) and [Large output handling](page:solution-output-guards), which are still proposed. Accepting a proposal settles its direction, and details on its page can still change. All five problems are in scope. Examples, test scenarios, and measurements are in [Examples and evaluation](page:agentic-evaluation).

| Proposal | Problem it addresses | Needs first | Hard to reverse |
| --- | --- | --- | --- |
| [Tracked tasks](page:solution-tracked-tasks) (built) | [Batch results](page:problem-batch-results), [plan handoff](page:problem-plan-handoff) | Nothing | Yes |
| [Shared operations](page:solution-operations) (built) | [Rebuilt steps](page:problem-low-level-operations) | Nothing | Yes |
| [Capabilities and permissions](page:solution-capabilities) | [Unlimited agents](page:problem-no-permissions) | Shared operations | Yes |
| [Plan steps with a capability](page:solution-plan-routing) | [Plan handoff](page:problem-plan-handoff) | Tracked tasks, capabilities | Yes |
| [Built-in agent workers](page:solution-agent-workers) | [Expensive sessions](page:problem-expensive-context) | Tracked tasks, shared operations, capabilities | Yes |
| [Agent controller](page:solution-agent-controller) | How built-in workers run, and how you watch and configure them | Built-in workers | Yes |
| [Agent cost and caching](page:solution-agent-cost) | [Expensive sessions](page:problem-expensive-context) | Agent controller | No |
| [Session reuse and resets](page:solution-session-policy) | [Expensive sessions](page:problem-expensive-context) | Built-in workers | No |
| [Large output handling](page:solution-output-guards) | [Expensive sessions](page:problem-expensive-context) | Built-in workers | No |

"Needs first" shows technical dependencies. Tracked tasks and the first two shared operations were built on 2026-12-26. The rest still needs a plan.

## Recommendation

Tracked tasks and shared operations came first, because everything else builds on them. Capabilities and plan steps with a capability come next, followed by the agent controller.

The two open proposals can wait. Until they are decided, agents use a new session for each task, and Pi handles large output in its usual way.

Record what the current workflow costs before the built-in agents replace any of it, because nobody has measured the expected saving.

## Limits that apply to every proposal

- The current `listen` and `ack` workflow keeps working for external agents.
- Core stays free of methodology. The embedded Playbook uses the same public API as any extension.
- The CLI remains the only interface for external agents. Built-in agents call the same operations through their controller. Operation definitions should not rule out MCP later.
- Plans never contain model names, providers, or worker IDs.
- Integrations with other systems belong to the agents. Atelier does not add its own connections to systems such as Jira or Confluence.
- No particular hardware or model provider is required.
