---
slug: solution-improving-windows-support
type: note
phase: discuss
order: 20
dependsOn:
  - problem-improving-windows-support
  - atelier-fully-supports-windows
  - atelier-says-which-tools-are-missing
  - a-task-waits-for-missing-search-tools
  - npm-command-works-on-windows-with-a-warning
  - built-in-agents-embed-the-pi-sdk
title: How to improve Windows support
summary: What has to change for full support of Windows, and what a prototype showed.
updatedAt: 2027-01-02T07:40:41.979Z
updatedBy:
  actorId: fdca9037-b1b6-46aa-93be-09e95d8d143d
  name: Fardjad Davari
  kind: cli
  keyId: 7bf49b59-06af-4720-9019-f480bfaa6782
---

Solves [Improve Windows support](page:problem-improving-windows-support).

## Decision

[Atelier fully supports Windows](/initiatives/software-atelier/views/decisions#record-atelier-fully-supports-windows). It replaces the earlier decision to say that agents on Windows are not tested.

[Atelier says which tools are missing](/initiatives/software-atelier/views/decisions#record-atelier-says-which-tools-are-missing), and downloads none of them.

[The command from npm works on Windows, with a warning](/initiatives/software-atelier/views/decisions#record-npm-command-works-on-windows-with-a-warning). The protection against the `bunfig.toml` of a project goes away for that command on all systems.

[[hyperagentic:question:q-windows-install]]

[[hyperagentic:question:q-windows-agent-tools]]

## What is already decided

- [Built-in agents embed the Pi SDK](/initiatives/software-atelier/views/decisions#record-built-in-agents-embed-the-pi-sdk)

## What changes

### Pages with CRLF

`parseMarkdownPage` in `filesystem-repository.ts` only finds a header that ends its lines with LF. Without one, it takes the whole file as text and saves a new header above it. The reader of the documentation already accepts both. The repository has to do the same, and a new workspace gets a `.gitattributes` that keeps LF.

### Replace a file that somebody has open

`rename` of Bun fails with `EPERM` as soon as another program has the target open, also if that program allows it to be deleted. I compared four ways, with three programs that read the file all the time:

| Way | Saved | Failed | Average |
| --- | --- | --- | --- |
| `rename`, as today | 272 | 4637 | 0.30 ms |
| `rename`, tried again for up to 2 seconds | 15 | 0 | 221 ms |
| Replace with POSIX semantics (`FileRenameInfoEx`) | 2957 | 2 | 0.35 ms |
| The same, tried again for up to 2 seconds | 3309 | 0 | 0.33 ms |

The last one is the choice. It also saved while a program held the file for 700 ms without sharing it. If a program holds a file longer than that limit, the save still fails, and the message has to say so.

### End and pause the commands of an agent

The controller puts each instance into a job object of Windows with `bun:ffi`, right after it starts it. The job has all commands that the instance starts, also those of Git Bash. It ends with the controller, even if somebody kills that.

- Each MCP server gets a job object of its own, inside of the one of the instance. In 45 of 45 starts on Windows, it had all processes of the server, also behind a `.cmd` or a script of Git Bash. The mark in the environment, which Linux uses, is missing in programs that Git Bash starts from another one of its programs.
- At the end of a turn, the controller ends every process of the job except the instance, its MCP servers, and `conhost.exe`. The instance has to ask for it, because it only sees some of the processes when it asks Windows for its own job.
- A pause uses `NtSuspendProcess` once for each process, and `NtResumeProcess` to continue. Suspensions add up, so the sweep must not repeat them.
- To stop an instance, the controller closes its channel. `SIGTERM` ends a process on Windows at once, so Pi could not clean up.

A process that an agent starts through WMI is not in the job. That stays a limit, and the documentation says so.

### Find the processes of a workspace

`NtQueryInformationProcess` and `ReadProcessMemory` give the command line, the folder, the parent, and the environment of a process. It read 136 of 153 processes in 6 ms. The others belong to the system or to other users. With it, `recovery activate` works without `--force`.

### Tools that are missing

An agent with shell commands needs Git Bash on Windows, and a role without them needs ripgrep and fd on every system. Before a task starts, Atelier looks for them. If one is missing, [the task waits](/initiatives/software-atelier/views/decisions#record-a-task-waits-for-missing-search-tools) and starts once it is installed. The `bash.exe` of WSL does not count, because Atelier cannot end what runs in there. The text could be:

> This agent needs ripgrep to search files, and it is not installed. Your system is Windows 11 (build 26200, x64). If you do not know how to install it, ask an AI and give it this text.

Atelier reads the system from the machine. It names no command to install something, because there are many ways.

### The command from npm

The first line of `src/bin.ts` keeps `--no-env-file` and loses `--config=/dev/null`. I tried the package of version 0.6.0 with that line on Windows. `atelier --version` starts, and a `.env` file stays ignored. In a folder with a `bunfig.toml`, the code that it names ran first.

The controller refuses to start without the option today, so that check changes as well. Agents still start with both options. The standalone program stays protected, and the documentation names it for projects that you do not trust.

### Smaller changes

- Windows finds a login folder through a network path such as `\\localhost\C$\...`, and the check in `secrets.ts` does not. It should refuse network paths outside the project. The spellings of `.env` that an earlier version of this page listed are all refused with Bun 1.5.0.
- Commands that Atelier prints have single quotes around a path. `cmd.exe` does not know them. Double quotes work in PowerShell, `cmd.exe`, and Git Bash.
- Alt+Enter has to do the same on every system. A `keybindings.json` in the folder of the instance did not change it in my test, so the step has to find the right place.
- `/dev/null` is `NUL` on Windows. No option of Bun works on both, so scripts take `devNull` from `node:os`.

## What I tried

A prototype with the replaced file, the job object, and the list of processes ran in a copy of the project on Windows.

| Tests | Before | With the prototype |
| --- | --- | --- |
| Commands of agents and the handoff to recovery | 4 of 5 fail | all 5 pass |
| Recovery after a crash, in memory | 5 fail | all pass, once the test compares paths with `/` |
| `bun run test` | 32 fail | 22 fail |
| `bun run test:real` | 15 of 100 fail | 11 of 100 fail |

On Linux, all 1,293 tests passed with it. Of the 22 that are left, 2 are about Alt+Enter, and 20 are about how the tests write paths or about quotes. The 11 are ripgrep, Alt+Enter, and tests that expect signals, file modes, `sh`, paths, or an error code of Bun as on Linux.

Ctrl+C in a real terminal works. The server ended in 0.1 seconds and removed its address file. The tests that say otherwise use `kill("SIGINT")`, which ends a process on Windows without asking it.

Atelier is fast enough there. Validating this workspace took 181 ms (76 ms on Linux). The first start of the standalone program took 5.7 seconds, and the next ones 0.3 seconds. The virus scanner probably checks the 225 MB once.

### With a real model

On 2 January 2027, agents with DeepSeek V4.1 Flash worked in a small project on Windows, in a folder with a space in its name and with CRLF files. Each row ran once. Git Bash was installed, and ripgrep was not.

| Task | Version 0.6.0 | With the prototype |
| --- | --- | --- |
| Run the tests, correct a mistake, run them again | Done, and the file kept CRLF | The same |
| Start a server in the background | It still ran after the task | It ended with the task, as on Linux |
| Search as a role without shell commands | Failed, because ripgrep is missing | The same |
| Somebody kills the controller during a command | The command, its shell, and the server stayed | Nothing stayed |

So agents already do their work on Windows. What is missing is that Atelier ends what they start, and says which tools they need. Pi only says "ripgrep (rg) is not available and could not be downloaded".

## What nobody has tried yet

- Installing Atelier only with the documentation, on a Windows without Bun and Git.
- A real agent on macOS or on ARM64 since these changes. The tests pass on both in CI.

Windows 10 needs no support. Longer work of an agent and a restart of Windows were tried in the last step of the plan.

## Test on the machine with Windows

It is a virtual machine with Windows 11, and the tests run there over SSH. Bun, Git, ripgrep, fd, and Chrome are installed. Biome needs the Visual C++ runtime, which is missing there. `docs/maintainers/how-to/test-on-windows.md` says how to set up such a machine.

`Bun.secrets` fails with error 1312 in an SSH session. Use a program from `scripts/try-atelier.ts`, which keeps its keys in a file, or the desktop.
