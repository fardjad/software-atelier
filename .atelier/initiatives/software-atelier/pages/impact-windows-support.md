---
slug: impact-windows-support
type: impact
phase: impact
order: 70
dependsOn:
  - problem-improving-windows-support
title: Impact of Windows support
summary: How we see that Atelier works on Windows as it does elsewhere.
updatedAt: 2027-01-02T02:29:59.110Z
createdBy:
  actorId: fdca9037-b1b6-46aa-93be-09e95d8d143d
  name: Fardjad Davari
  kind: cli
  keyId: 7bf49b59-06af-4720-9019-f480bfaa6782
updatedBy:
  actorId: fdca9037-b1b6-46aa-93be-09e95d8d143d
  name: Fardjad Davari
  kind: cli
  keyId: 7bf49b59-06af-4720-9019-f480bfaa6782
---

Shows whether the work on [Improve Windows support](page:problem-improving-windows-support) helped.

## What should get better

Somebody on Windows installs Atelier, shares a workspace with people on Linux and macOS, and lets agents work, without losing a change and without leftover processes. On Linux and macOS, people only notice two changes. The command from npm loads the `bunfig.toml` of a project, and the documentation warns about it. A task waits if its role cannot search because ripgrep or fd is missing.

## How it was before

On 1 January 2027, 32 of 1,293 tests and 15 of 100 tests with real programs failed on Windows, and 467 of 540 saves failed while other programs read the file. The command from npm did not start. CI did not run on Windows or macOS.
