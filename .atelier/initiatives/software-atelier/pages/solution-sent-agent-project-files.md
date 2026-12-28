---
slug: solution-sent-agent-project-files
type: note
phase: discuss
order: 21
parentSlug: discussions
dependsOn:
  - problem-sent-agent-project-files
  - one-task-edits-project-files-at-a-time
  - a-waiting-agent-keeps-its-place
title: Project files for a sent agent
summary: Take them for the sender's task, say that the sender takes care, or
  remove the tool.
updatedAt: 2026-12-28T21:23:09.394Z
---

Solves [A sent agent cannot take the project files](page:problem-sent-agent-project-files). The *sender* is the agent that sent the researcher.

[[hyperagentic:question:q-sent-agent-project-files]]

## Decision

[A sent agent leaves project files to its sender](/initiatives/software-atelier/views/decisions#record-a-sent-agent-leaves-project-files-to-its-sender).

A sent agent does not take the project files itself. It learns that the agent that sent it takes care of them, and the instructions for sent agents say so. This is a very small change in one place and matches what agents are told now. If the sender forgot to take the files, another agent can change files while the sent agent runs checks.

## What is already decided

- [One task edits project files at a time](/initiatives/software-atelier/views/decisions#record-one-task-edits-project-files-at-a-time)
- [A waiting agent keeps its place](/initiatives/software-atelier/views/decisions#record-a-waiting-agent-keeps-its-place)

## What the fix has to cover

- Taking the files fails with `Claim "" is no longer valid.`, because a sent agent has no claim.
- Giving them back answers "You keep them until your task is done, because the task changes project files." That is wrong for a sent agent, which has no task (`place()` in `src/infrastructure/agents/controller.ts`).
- A sent agent never gets `edit` or `write`, so only the tool `atelier_project_files` is affected (`src/infrastructure/agents/pi/instance.ts`). Its shell can still run checks.
- The sender is told to take the files before the researcher runs checks. Nothing makes sure that it did, and the decision leaves that risk with the sender: if it forgot, another agent can change files during the checks.
- The fix changes the answer for a sent agent and the instructions for sent agents to say that the sender takes care of the files.

## Options

| Option | For | Against |
| --- | --- | --- |
| Take them for the sender's task | The call does what it says, also if the sender forgot to take them. The sender waits for the answer anyway | More code and tests than the others, mainly for giving the files back |
| **Say that the sender takes care** (chosen) | A few lines in one place. It matches what agents are told now | If the sender forgot, another agent can change files during the checks, and a check can fail because of unfinished work |
| Do not give sent agents the tool | A sent agent cannot call what it does not have | One instance answers questions and also gets tasks of its own, where it needs the tool, so its tools would have to change in between. The shared instructions still say to take the files. The same gap as above remains |

A claim of its own for the sent agent does not work: it would wait for the files that its sender has, while the sender waits for its answer.
