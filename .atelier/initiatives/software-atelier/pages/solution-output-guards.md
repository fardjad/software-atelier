---
slug: solution-output-guards
type: note
phase: discuss
order: 21
parentSlug: discussions
dependsOn:
  - problem-large-outputs
  - pi-handles-large-outputs
  - agents-send-the-researcher-for-large-outputs
title: Shorter outputs for agents
summary: "An idea: keep the full output, and give the agent only the relevant lines."
updatedAt: 2026-12-28T05:37:28.600Z
---

Solves [Large outputs fill the context](page:problem-large-outputs).

[[hyperagentic:question:q-large-outputs]]

## What is already decided

- [Pi handles large outputs](/initiatives/software-atelier/views/decisions#record-pi-handles-large-outputs)
- [Agents send the researcher for large outputs](/initiatives/software-atelier/views/decisions#record-agents-send-the-researcher-for-large-outputs)

## Options

You decided to leave this to Pi for now. The idea for later goes further:

When an output exceeds a size limit, Atelier stores the full text and gives the agent a short version. It has the command, the exit code, the relevant lines, and a reference to the full text. The agent can ask for specific parts.

- Use ordinary parsing for structured output. Use a small model only when parsing is not enough, and ask it a narrow question.
- In the example of the test run, the agent gets the three test names, the first relevant stack frame of each, the exit code, and a reference to the log.

This idea comes from [Fardjad's fork of jcode](https://github.com/fardjad/jcode). We would copy the approach and not depend on that project.

### Tradeoffs

- An extract can miss the line that matters, so the full output must stay available.
- Stored output can contain secrets. They have to be removed before it is saved or sent to a model, and only the task that produced it should have access.
- The size limit and how long to keep stored output should be settings.

## Recommendation

Keep it with Pi until the cost of a real plan shows that outputs are a large part of it.
