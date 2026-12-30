---
slug: problem-web-app-does-not-know-who-asks
type: problem-brief
phase: discover
order: 120
title: The web app does not know who sends a request
summary: Everything that reaches the port counts as the user, so Atelier can
  only be used on one machine and cannot protect anything from local programs.
updatedAt: 2026-12-30T07:40:28.860Z
---

## Problem

The web app cannot tell who sends it a request. It treats every request that reaches it as yours, so it has to stay on `127.0.0.1`, and even there it cannot protect anything from other programs.

## Example

A coding agent runs in a sandbox that may reach `localhost`. It can send the same request that the browser sends when you press **Accept**. Atelier saves the decision as accepted by you, and other agents build on it.

## Who is affected

| Who | What happens today |
| --- | --- |
| Someone whose agents can reach `localhost` | An agent can accept a decision, answer a question, write a comment, or send a signal as the user |
| Someone on a machine with several user accounts | Every other account can read and change the workspace through the port |
| Someone who wants to read or answer on a phone or a second computer | It is not possible. The documentation warns against tunnels and proxies |
| Someone whose agent runs in a container or a virtual machine | The agent cannot reach the web app, and no setting changes that |

## What we know

```mermaid
flowchart LR
  B[Your browser] --> P[Port 4173]
  C[atelier commands, listeners, and controllers] --> P
  X[Any other local program, account, or tunnel] --> P
  P --> H{Do Host and Origin look local?}
  H -->|yes| Y[Treated as you]
  H -->|no| N[Refused]
```

- The only check is `rejectNonLocalRequest` in `src/infrastructure/web-server/local-only.ts`. It compares the `Host` and `Origin` headers. A program that is not a browser can send what it wants in them, or leave `Origin` out. On 30 December 2026, a plain `curl` could read the list of initiatives of this project.
- Commands and listeners send a `session` with each request. It is no secret: `GET /api/web-app` gives it to everybody. It only shows that the web app did not restart in between.
- Atelier notes whether a change came from the browser, from a command, or from a built-in agent. This depends on the route that was used, not on who used it. A request to the routes of the browser counts as yours (`docs/user/how-to/run-agents.md`, "Let `atelier` through a sandbox").
- The WebSockets for live updates, for the console of an agent, and for the controller have the same check and no other. Who reaches the console can type to an agent that has a shell.
- The web app speaks only HTTP. On a network, others could read and change what it sends.
- `SECURITY.md` describes most of this under "Local use only" and says that a login comes later.

## Why now

Atelier is about to write files that decide which programs your agents start ([How to edit what agents read](page:solution-edit-agent-inputs)). Without knowing who asks, it would write them for every local program.

## Continue

The proposal is in [How you and the CLI sign in](page:solution-sign-in).
