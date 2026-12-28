---
slug: solution-output-guards
type: note
phase: discuss
order: 21
parentSlug: discussions
dependsOn:
  - problem-large-outputs
  - atelier-shortens-large-outputs
  - agents-send-the-researcher-for-large-outputs
title: Shorter outputs for agents
summary: Keep the full output, and give the agent only the relevant lines.
updatedAt: 2026-12-28T06:01:55.649Z
---

Solves [Large outputs fill the context](page:problem-large-outputs).

[[hyperagentic:question:q-large-outputs]]

## Decision

[Atelier shortens large outputs](/initiatives/software-atelier/views/decisions#record-atelier-shortens-large-outputs). This replaces the earlier decision to leave it to Pi. The work is not planned yet.

## What is already decided

- [Agents send the researcher for large outputs](/initiatives/software-atelier/views/decisions#record-agents-send-the-researcher-for-large-outputs)

## How it works

When an output exceeds a size limit, Atelier stores the full text and gives the agent a short version. It has the command, the exit code, the relevant lines, and a reference to the full text. The agent can ask for specific parts.

- Use ordinary parsing for structured output. Use a small model only when parsing is not enough, and ask it a narrow question.
- In the example of the test run, the agent gets the three test names, the first relevant stack frame of each, the exit code, and a reference to the log.

This idea comes from [Fardjad's fork of jcode](https://github.com/fardjad/jcode). We would copy the approach and not depend on that project.

### Tradeoffs

- An extract can miss the line that matters, so the full output must stay available.
- Stored output can contain secrets. They have to be removed before it is saved or sent to a model, and only the task that produced it should have access.
- The size limit and how long to keep stored output should be settings.

## Still open

These points need an answer before the work is planned. A model of the parts would help here:

- Which limit starts it, and how long the full text is kept
- How Atelier finds and removes secrets before it saves an output. Pi already saves the full text in a file today
- Which formats get a parser first. I suggest the output of tests, type checks, and linters, because agents run these most
- How it works together with the researcher, who already gives short answers with exact quotes
