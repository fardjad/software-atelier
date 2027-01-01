---
slug: solution-improving-windows-support
type: note
phase: discuss
order: 20
dependsOn:
  - problem-improving-windows-support
  - built-in-agents-embed-the-pi-sdk
title: How to improve Windows support
summary: Solve the problem now, or say that Windows is not tested.
updatedAt: 2027-01-01T12:08:39.736Z
updatedBy:
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
---

Solves [Improve Windows support](page:problem-improving-windows-support).

[[hyperagentic:question:q-windows-commands]]

## Decision

[Agents on Windows are not tested](/initiatives/software-atelier/views/decisions#record-agents-on-windows-are-not-tested). Only the sentence in the documentation is left to write.

## What is already decided

- [Built-in agents embed the Pi SDK](/initiatives/software-atelier/views/decisions#record-built-in-agents-embed-the-pi-sdk)

## Options

| Option | What it does | Cost |
| --- | --- | --- |
| Say that it is not tested | The documentation says that built-in agents are not tested on Windows, and what can keep running | Very small |
| Use a job object | Windows can put an agent and all its commands into one group, and end them together | Medium. It needs native calls and a machine with Windows for the tests |
| Leave it | Nobody knows until it happens | None |

## Research on Windows (29 December 2026)

The decision above still stands. The research shows that a job object works, and that the limit is larger than the documentation says.

I ran small Bun scripts on the `winvm` machine (Windows 11, build 26200, x64, Bun 1.5.0, Git Bash 2.56). They start processes the way Pi and Atelier do. They do not run Pi or Atelier themselves.

### What stays running today

| When | What stays on Windows |
| --- | --- |
| An agent is shut down, or the controller stops or dies | The running command, background commands, and MCP servers behind `cmd.exe` that ignore a closed input. Only direct children end |
| A command is aborted or times out | Programs that come with Git Bash, such as `sleep` and `cat`. Native programs, such as `bun`, end |
| A turn ends | Every background command (read from the code) |
| An agent is paused | Its commands go on. `SIGSTOP` fails with `ERR_UNKNOWN_SIGNAL` |

`child.kill("SIGTERM")` ends a process on Windows at once. The handlers of the instance for `SIGTERM` and `disconnect` never run, so Pi cannot end anything on the way out. This makes "Pi itself ends the commands that it still knows" in the problem wrong for an agent that is shut down.

The second row comes from Pi, which uses `taskkill /F /T`. That does not reach the programs of Git Bash.

### Finding commands

| Started as | Environment mark | Job object |
| --- | --- | --- |
| `start /b`, `Start-Process`, or a detached child | Found | Ended |
| A program of Git Bash in the background, such as `sleep` or `sh` | Missed | Ended |
| An MCP server behind `cmd.exe` | Found | Ended |
| Through WMI (`Win32_Process.Create`) | Missed | Missed |

Windows does show the environment of other processes, although `commands.ts` says it does not. It takes `NtQueryInformationProcess` and `ReadProcessMemory` with fixed offsets, and a scan of 186 processes took 5 ms. The mark alone is still not enough, because the programs of Git Bash do not have it in the environment that Windows sees.

A job object with `KILL_ON_JOB_CLOSE` and without breakaway caught everything except the WMI case. The WMI service starts that process, so it is not a child of the agent.

### A small fix without native calls

`bun --no-orphans <instance>` makes Bun create such a job itself. In the test, stopping the instance or killing the controller ended its commands, and background commands kept running while the instance lived. It does nothing at the end of a turn or for a pause, and I did not test it with programs of Git Bash.

Use the option, not `BUN_FEATURE_FLAG_NO_ORPHANS`. Commands inherit the variable, and then a Bun server that an agent starts in the background ends together with its shell. The standalone program passes no Bun options to its instances, so it needs another way, which I did not test.

### How I would solve it completely

The controller creates one job for each instance with `bun:ffi` and puts the instance in right after the start. All of this worked in a test:

1. List the members of the job to find the commands. Leave out the instance, `conhost.exe`, and at the end of a turn the MCP servers, which the environment mark identifies.
2. End single commands with `process.kill`, and all of them with `TerminateJobObject`.
3. Pause with `NtSuspendProcess` and continue with `NtResumeProcess`. Suspensions add up, so each process gets one. The current sweep every 250 ms must not suspend it again.

The instance ends commands after each turn itself today. On Windows it has to ask the controller for this.

`bun:ffi` also worked in a compiled program. Bun says that it works on [Windows ARM64 since 1.4](https://bun.com/blog/bun-v1.4), which I could not test.

### Other things that Windows needs

Agents can open some `.env` files. `prod.env::$DATA` and the short name `ENV~1` of `.env` both opened the file and passed the check in `pi/secrets.ts`. `realpathSync.native` turns both into the real name, so using it there should close this. It is a separate problem from the commands and is worth fixing even if the rest waits.

The `bash` tool needs [Git for Windows](https://git-scm.com/download/win). Without it, Pi reports that it found no shell (read from the code). The documentation does not say this.

### Portable Git for Windows

Yes. Atelier can download a pinned portable Git for Windows and make it available to Pi without installing Git.

Git stays optional. Atelier should still start and work on a machine without Git, with fewer features. The portable copy below is for the `bash` tool, and for Atelier's own Git calls when it is there, not a requirement to start Atelier.

Pi takes `shellPath` from its settings before it searches the usual locations. Atelier creates Pi's settings in memory in `src/infrastructure/agents/pi/instance.ts`, so setting `shellPath` to the downloaded `<folder>\bin\bash.exe` is enough for the `bash` tool. No change to Pi is needed.

The download is the official PortableGit self-extracting archive for the pinned version. Release assets name the architecture: `PortableGit-<version>-64-bit.7z.exe` for x64 and `PortableGit-<version>-arm64.7z.exe` for ARM64. The release checked on 29 December 2026 (2.56.1.2) has no 32-bit PortableGit, only MinGit, which leaves out Bash. The pinned version also chooses which Windows versions are supported. The release notes list a SHA-256 for each asset; Atelier can keep the expected hash with the version and check it before extracting.

Atelier extracts the archive with `-o<folder> -y` into a persistent cache keyed by version and architecture. It cannot use the agent instance's temporary home, which is deleted when the instance ends. The first Windows run downloads about 70 MB; later runs reuse the cache.

Two things matter when an instance starts:

- The shell path must exist before Pi builds a session. Pi throws `Custom shell path not found` for a missing `shellPath`. Atelier should prepare the portable copy before starting an instance, and leave `shellPath` unset when it cannot download it, so Pi can still find an installed Git.
- Atelier's own Git calls (`changed-files.ts`, `git-baseline.ts`, and the change tracker in `git-change-tracker.ts`) start `git` from `PATH`, not through Pi. They should be optional: when Git is missing, Atelier leaves out what needs them instead of failing. That affects the detected changes and diffs in task results, the list of files changed while the server was away (`changed-files.ts`), and the Git baseline that checks whether a warm context can be reused (`git-baseline.ts`). `git-baseline.ts` already returns `null` when Git fails, and the change tracker already ignores Git errors. `changed-files.ts` does not catch a missing `git` yet and reports an error. When the portable `git.exe` is there, Atelier can use it for these calls, but the app must work without it. Inside the `bash` tool, `<folder>\bin\bash.exe` sets `PATH`, so commands can call `git` and the other tools of Git Bash.

The controller has to run in the desktop session. `Bun.secrets` worked there, but failed with error 1312 in the session of the Herdr pane, which has no desktop.

The options that keep a project's `.env` and `bunfig.toml` out of Bun work on Windows.

CI only runs on Linux. A `windows-latest` job for the process tests would check this without the VM.

### Testing on winvm again

`herdr --machine winvm pane run w1:p1 '<command>'` runs a command. Bun is at `$HOME\.bun\bin\bun.exe` and not on the `PATH`. Git is not installed. I used a portable copy and removed it with my scripts.
