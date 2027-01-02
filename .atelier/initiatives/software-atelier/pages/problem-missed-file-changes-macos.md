---
slug: problem-missed-file-changes-macos
type: problem-brief
phase: discover
order: 130
title: Atelier misses some file changes on macOS
summary: When another program changes files, the browser on macOS can show an
  old state. A test missed 1.7% of changes there, and none on Linux and Windows.
updatedAt: 2027-01-02T14:41:49.953Z
createdBy: &a1
  actorId: fdca9037-b1b6-46aa-93be-09e95d8d143d
  name: Fardjad Davari
  kind: cli
  keyId: 7bf49b59-06af-4720-9019-f480bfaa6782
updatedBy: *a1
---

## Problem statement

On macOS, Atelier does not hear about every file that another program changes. The browser can then show an old state until the next change that Atelier does hear about, or until you reload the page. Nothing says that something was missed.

In a stress test, macOS missed 205 of 12,000 changes (1.7%). Linux and Windows missed none of 2,400 each.

## Who is affected

People who use Atelier on macOS, when another program writes files that Atelier watches:

- a `git pull` or a change of branch that brings other pages or records
- an editor or an agent that changes a file in the documentation of the project

Not affected:

- **Changes through Atelier.** The browser, built-in agents, and `atelier` commands save through the server, which tells the browser itself.
- **Keys and people.** The server also checks them every 15 seconds (`src/infrastructure/web-server/key-watch.ts`).
- **Saved data.** Only the message about a change gets lost, and not the change.

## What we know

The test watches a folder in the same way as the server. It adds a file two folders deep, waits up to 4 seconds for the message, then removes the tree and waits again. It does this in four folders at the same time. Each system ran Bun 1.5.0.

Missed changes, by the time between the start of watching and the first change:

| System                                     | At once         | After 50 ms    | After 300 ms   | Total             |
| ------------------------------------------ | --------------- | -------------- | -------------- | ----------------- |
| macOS 26.7.3, ARM64, five GitHub machines  | 103 of 4,000    | 44 of 4,000    | 58 of 4,000    | 205 of 12,000     |
| Windows 11 Pro, x64, one virtual machine   | 0 of 800        | 0 of 800       | 0 of 800       | 0 of 2,400        |
| Linux, x64, one computer                   | 0 of 800        | 0 of 800       | 0 of 800       | 0 of 2,400        |

- All five macOS machines missed changes, at each of the three waiting times ([run on GitHub](https://github.com/fardjad/software-atelier/actions/runs/53269712507)).
- Waiting before the first change helps only a little, so a slow start of the watcher explains only a part of it.
- On macOS, both new files and removed folders were missed. Often, the message about the new file came, and the one about the removed folder did not.
- Atelier uses `watch` of `node:fs` with `recursive` (`src/infrastructure/adapters/persistence/disk.ts`). The server relies on it alone for the workspace and for the documentation (`watchWorkspace` and `watchDocs` in `src/infrastructure/web-server/server.ts`).
- The problem is not new in version 0.7.0. The watching code is the same as in 0.6.0.
- The test for watching in `test/real/disk.real.ts` repeats a change that was not heard, since commit `cf70164`. So CI does not fail because of this problem, and would not show that it got worse.

## What we do not know

- **How often people notice it.** Nobody has seen it in the browser yet. The test makes many changes at once, and one `git pull` usually changes several files, of which one message is enough to refresh the browser. A single file that changes alone is the most likely case.
- **Whether the cause is Bun or macOS.** We did not run the same test with Node.js.
- **Whether it happens on Intel Macs, or on a Mac that is not a virtual machine.** All five machines were ARM64 machines of GitHub.
- **Whether Linux and Windows never miss a change.** They had fewer changes than macOS, on one machine each. At the rate of macOS, about 40 of 2,400 would have been missed.
- **What a missed change of an extension does.** The server hears about those in the same way, and we did not look at it.
