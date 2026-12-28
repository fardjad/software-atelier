---
slug: problem-sent-agent-project-files
type: problem-brief
phase: discover
order: 21
title: A sent agent cannot take the project files
summary: A researcher sent by another agent gets `Claim "" is no longer valid.`
  when it takes the project files.
updatedAt: 2026-12-28T21:19:21.036Z
---

A built-in agent can send the researcher with a question. The researcher runs in an instance of its own and has no claim of its own. When it calls `atelier_project_files` with `take: true`, it gets `Claim "" is no longer valid.` instead of an answer.

## Example

A reviewer starts the researcher to run the checks. The researcher calls `atelier_project_files` to take them. The tool fails with:

```
Claim "" is no longer valid.
```

## What we know

- The controller starts a sent agent with `claimId: ""` in `send()` (`src/infrastructure/agents/controller.ts`).
- `place()` sends `work.claimId` to the service without checking `work.sentBy` (`src/infrastructure/agents/controller.ts`). Other calls, such as `tool` and `operation`, leave `claimId` out for sent agents.
- The hub passes the claim id to `takeProjectFiles()`, which calls `setProjectPlace()`. That throws when no running task holds the claim (`src/application/signal-tasks.ts`).
- Every built-in agent, including the researcher, gets `atelier_project_files` and the instruction to take the project files before running checks (`src/infrastructure/agents/instructions.ts`). The researcher cannot edit files, but it can run shell commands.
- The parent is told to take the project files before the researcher runs checks. A researcher that calls the tool still fails, whether the parent took them or not.
- No test covers a sent agent that calls `atelier_project_files`.

## Continue

The options are in [Project files for a sent agent](page:solution-sent-agent-project-files).
