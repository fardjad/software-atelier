---
slug: problem-improving-windows-support
type: problem-brief
phase: discover
order: 110
title: Improve Windows support
summary: On Windows, pages can lose their header, saves can fail, and commands
  of agents keep running.
updatedAt: 2027-01-01T19:51:01.681Z
updatedBy:
  actorId: fdca9037-b1b6-46aa-93be-09e95d8d143d
  name: Fardjad Davari
  kind: cli
  keyId: 7bf49b59-06af-4720-9019-f480bfaa6782
---

Atelier has programs for Windows, but a person there cannot rely on them. It can lose the header of a page, it can refuse to save, and it leaves commands of agents running.

## Examples

A team shares its workspace with Git. Git for Windows gives Ann every page with Windows line endings (CRLF). She corrects one word. Her page loses its title, its phase, and its links, and its old header is now part of the text.

Bob has a page open in another program while an agent saves it. Windows refuses to replace the file, and the save fails.

An agent starts a development server in the background. You stop the agent. On Linux, the server ends as well. On Windows, it keeps running and blocks its port.

## What we know

Measured on 1 January 2027 with version 0.6.0, on Windows 11 x64 with Bun 1.5.0 and Git 2.56.1.

| What | What happens on Windows |
| --- | --- |
| Installed with `bun install -g` | `atelier` ends with an error before it starts |
| A page with CRLF is saved | It loses its title, phase, and links |
| Other programs read a file that is saved | 467 of 540 saves failed in a stress test with three readers |
| An agent is stopped or paused | Not all of its commands end or stand still |
| `atelier recovery activate` | It cannot list processes, and needs `--force` |
| Alt+Enter in the console of an agent | It leaves no message for later, because Pi uses Ctrl+Q there |
| A role without shell commands searches files | It fails if ripgrep is not installed |
| `bun run test` | 32 of 1,293 tests fail, and 38 with the line endings that Git sets by default |
| `bun run test:real` | It does not start. With that corrected, 15 of 100 tests fail |

All 1,293 tests pass on Linux. Most of the 32 failures are in the tests themselves, such as `/` in an expected path. CI only runs on Linux, so nobody sees any of this.

## Continue

What to do about it is in [How to improve Windows support](page:solution-improving-windows-support), and how we see that it helped in [Impact of Windows support](page:impact-windows-support).
