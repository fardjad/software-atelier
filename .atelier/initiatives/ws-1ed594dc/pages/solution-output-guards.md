---
slug: solution-output-guards
type: note
phase: discuss
order: 28
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-output-guards
  - problem-expensive-context
  - solution-agent-workers
title: Large output handling
summary: Store oversized tool results and give the agent a short extract with a
  link to the full text.
updatedAt: 2026-12-26T18:38:30.877Z
---

Addresses [One session pays for everything](page:problem-expensive-context). It only applies to agents that Atelier runs, so it needs [Built-in agent workers](page:solution-agent-workers).

## Proposal

When a tool result exceeds a size limit, Atelier stores the full result and gives the agent a short version. The short version keeps the command, exit code, the relevant lines, and a reference to the full text. The agent can request specific parts of the original.

Use ordinary parsing for structured output. Use a small model only when parsing is not enough, and ask it a narrow question.

## Example

A test run prints 40,000 lines with three separate failures. The agent receives the three test names, the first relevant stack frame for each, the exit code, and a reference to the log.

## Tradeoffs

An extract can miss the line that matters, so the full output must stay available. Stored output can contain secrets. Secrets have to be removed before saving or sending the output to a model, and access should be limited to the task that produced it.

The size limit and how long to keep stored output should be settings.

This idea comes from J-Code. We would copy the approach and not depend on that project.
