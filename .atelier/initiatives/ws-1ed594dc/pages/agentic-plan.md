---
slug: agentic-plan
type: note
phase: plan
order: 10
dependsOn:
  - dec-agentic-plan-foundation
  - dec-agentic-plan-step-tasks
  - dec-plan-affected-pages
  - solution-operations
  - solution-tracked-tasks
  - dec-plan-after-failure
  - dec-plan-approval-check
  - dec-plan-where-to-build
  - dec-plan-build-commits
  - dec-plan-keep-outdated
  - dec-plan-name-initiative
title: Tracked tasks and shared operations
summary: "The first part of agentic execution: results for each comment, and one
  checked command to apply a decision."
updatedAt: 2026-12-26T21:38:08.113Z
---

This plan is finished, and the build report describes the result. The next plan is [First built-in agents](page:agents-plan).

## Outcome

You send four comments and one cannot be done. Three are resolved with their own results, and the fourth stays open with a reason.

You execute a plan and one step needs your input. The other steps finish where possible. The waiting step links to its question, and your answer leads the agent back to it.

You approve a decision that affects three pages. The agent applies it with one command, which checks everything before it saves and tells you which other pages refer to the decision.

This plan implements [Tracked tasks](page:solution-tracked-tasks) and [Shared operations](page:solution-operations). The [Agent controller](page:solution-agent-controller) gets its own plan afterwards.

## How to review

All steps are done. You can find them in the archived steps of the plan.

## Documentation affected

- `SKILL.md`: how agents finish tasks and run operations
- `docs/user/reference/cli.md`: the new commands
- `docs/user/explanation/architecture.md`: tasks and the operation contract
- `docs/user/how-to/extend-atelier.md`: how an extension adds an operation
