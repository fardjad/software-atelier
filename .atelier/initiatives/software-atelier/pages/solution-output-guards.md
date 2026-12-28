---
slug: solution-output-guards
type: note
phase: discuss
order: 10
dependsOn:
  - pi-handles-large-outputs
  - agents-send-the-researcher-for-large-outputs
  - open-problems
title: Large output handling
summary: "An idea: store oversized tool results and give the agent a short
  extract with a link to the full text."
updatedAt: 2026-12-27T22:56:26.745Z
---

Addresses large outputs that fill the context, from the list of [what is left](page:open-problems). It only applies to the [built-in agents](/initiatives/software-atelier/iterations/iter-2dbfc48b/pages/solution-agent-workers).

## What is decided

Atelier uses what Pi does and does not shorten outputs itself for now. When an agent expects a lot of output, it sends the [researcher](/initiatives/software-atelier/iterations/iter-2dbfc48b/pages/solution-agent-workers) and gets a short answer.

## What Pi already does

Pi shortens long command output to the last 2,000 lines or 50 KB, saves the full text in a file, and tells the agent where it is. The idea below goes further and is kept for later.

## Idea for later

When a tool result exceeds a size limit, Atelier stores the full result and gives the agent a short version. The short version keeps the command, exit code, the relevant lines, and a reference to the full text. The agent can request specific parts of the original.

Use ordinary parsing for structured output. Use a small model only when parsing is not enough, and ask it a narrow question.

## Example

A test run prints 40,000 lines with three separate failures. The agent receives the three test names, the first relevant stack frame for each, the exit code, and a reference to the log.

## Tradeoffs

An extract can miss the line that matters, so the full output must stay available. Stored output can contain secrets. Secrets have to be removed before saving or sending the output to a model, and access should be limited to the task that produced it.

The size limit and how long to keep stored output should be settings.

This idea comes from J-Code. We would copy the approach and not depend on that project.
