---
slug: plan-windows-support
type: executable-plan
phase: plan
order: 60
dependsOn:
  - solution-improving-windows-support
title: Plan for Windows support
summary: "Twelve steps to full support for Windows: first what can lose data,
  then agents, the installation, and CI."
updatedAt: 2027-01-01T20:21:52.118Z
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

Carries out [How to improve Windows support](page:solution-improving-windows-support).

The steps come one after the other where they change the same files. After `windows-save`, no change is lost any more, and after `windows-recovery`, agents end and pause as on Linux. `windows-guard` only needs the first step, so it can run beside the others.

`windows-install` changes something on Linux and macOS as well: the command from npm no longer ignores the `bunfig.toml` of a project. The same step adds the warning to the documentation.

The last step needs the machine with Windows and a key for a model.
