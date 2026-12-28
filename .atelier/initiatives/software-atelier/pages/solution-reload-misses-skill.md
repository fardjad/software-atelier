---
slug: solution-reload-misses-skill
type: note
phase: discuss
order: 18
parentSlug: discussions
dependsOn:
  - problem-reload-misses-skill
  - manage-running-agents-in-the-browser
  - each-agent-has-its-own-skills-and-tools
title: Make a reload reliable
summary: Find the cause, or check the result of a reload.
updatedAt: 2026-12-28T06:06:56.572Z
---

Solves [A reload sometimes misses a new skill](page:problem-reload-misses-skill).

[[hyperagentic:question:q-reload-misses-skill]]

## Decision

[Find the cause of reloads that miss a skill](/initiatives/software-atelier/views/decisions#record-find-the-cause-of-reloads-that-miss-a-skill). The work is not planned yet. It needs a step of its own, because it puts load on the computer while it runs.

## What is already decided

- [Manage running agents in the browser](/initiatives/software-atelier/views/decisions#record-manage-running-agents-in-the-browser)
- [Each agent has its own skills and tools](/initiatives/software-atelier/views/decisions#record-each-agent-has-its-own-skills-and-tools)

## Options

| Option | What it does | Cost |
| --- | --- | --- |
| Find the cause | Run the test many times under load, with a log of each step of the reload, until it fails | Unknown, but the result is certain |
| Check after each reload | Atelier compares what the agent loaded with what should be there, and reloads once more | Small, but it hides the cause |
| Leave it | A second reload helps | None |
