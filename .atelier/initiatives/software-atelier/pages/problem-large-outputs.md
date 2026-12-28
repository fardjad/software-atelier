---
slug: problem-large-outputs
type: problem-brief
phase: discover
order: 21
title: Large outputs fill the context
summary: Up to 50 KB of each command output stay in the context of an agent.
updatedAt: 2026-12-28T10:17:51.164Z
---

A long command output stays in the context of the agent. Each further turn sends it to the model again, so it costs money and leaves less room for the work.

## Example

A test run prints 40,000 lines with three failures. The agent needs three names and a few lines, but gets the last 2,000 lines.

## What we know

- This is only about the built-in agents.
- Pi shortens a long output to the last 2,000 lines or 50 KB, saves the full text in a file, and tells the agent where it is.
- The other roles can send the researcher, and get a short answer with exact quotes.

## Continue

The options and the decision are in [Shorter outputs for agents](page:solution-output-guards).
