# Installation and commands

## Installation

`mise` with the GitHub release and the archives give you a program that needs nothing else. With the npm package, you need [Bun](https://bun.sh/) and can also use Atelier as a library.

| Method             | Command                                                                                       | Requires Bun? | Loads extensions |
| ------------------ | --------------------------------------------------------------------------------------------- | ------------- | ---------------- |
| mise (binary)      | `mise use -g github:fardjad/software-atelier`                                                 | No            | Yes              |
| mise (npm)         | `mise use -g npm:software-atelier`                                                            | Yes           | Yes              |
| Standalone binary  | Download archive from [GitHub Releases](https://github.com/fardjad/software-atelier/releases) | No            | Yes              |
| Bun global CLI     | `bun add -g software-atelier`                                                                 | Yes (>= 1.5)  | Yes              |
| Bun one-off        | `bunx software-atelier --help`                                                                | Yes (>= 1.5)  | Yes              |
| Library dependency | `bun add software-atelier`                                                                    | Yes (>= 1.5)  | Yes              |

### Projects that you do not trust

Use the standalone program for them. The command from npm, which Bun and mise (npm) install, runs in Bun. Bun loads the `bunfig.toml` of the folder where you start it, before any code of Atelier runs. This file can name a script, and the script then runs with your rights. This is true for every command, such as `atelier serve`, and also for the controller, which has your key for the models.

The standalone program does not load this file. Both ignore the `.env` files of the project.

### Windows

Atelier supports Windows 11. What you need depends on how you use Atelier:

| To                                             | You need                                                                                                             |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Run the standalone program                     | Nothing else                                                                                                         |
| Run the command from npm                       | [Bun](https://bun.sh/) 1.5 or newer                                                                                  |
| See which files a task changed                 | [Git for Windows](https://gitforwindows.org/)                                                                        |
| Use built-in agents that run shell commands    | Git Bash, which comes with Git for Windows                                                                           |
| Use built-in agents that run no shell commands | [ripgrep](https://github.com/BurntSushi/ripgrep) and [fd](https://github.com/sharkdp/fd), in a folder in your `Path` |

If a program for agents is missing, their tasks wait, and Atelier says which one it is. [Install what agents need](../how-to/run-agents.md#install-what-agents-need) has more about this.

To use the command from npm, install Atelier with Bun, and open a new terminal:

```powershell
bun add -g software-atelier
atelier --version
```

Or take the archive for Windows from [GitHub Releases](https://github.com/fardjad/software-atelier/releases), and put `atelier.exe` into a folder that is in your `Path`. Windows can warn about it, because the program has no signature. Compare the archive with `checksums.txt` before you allow it. The first start takes a few seconds.

The password store of Windows does not open over SSH, so `atelier serve` and `atelier controller` cannot start there. Start them in the session of the desktop. If you only have SSH, a scheduled task can start them there while you are logged on. Run this in PowerShell, with the folder of your project:

```powershell
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c atelier serve > serve.log 2>&1' -WorkingDirectory 'C:\path\to\project'
$user = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
Register-ScheduledTask -TaskName 'Atelier' -Action $action -Principal $user
Start-ScheduledTask -TaskName 'Atelier'
```

The first time, `serve.log` has the link that signs you in, so delete the file afterwards. Delete the task when you do not need it any more:

```powershell
Unregister-ScheduledTask -TaskName 'Atelier' -Confirm:$false
```

### Standalone binary targets

Every GitHub Release publishes precompiled archives and `checksums.txt` for:

- `darwin-arm64` (Apple Silicon macOS), `.tar.gz`
- `darwin-x64` (Intel macOS), `.tar.gz`
- `linux-arm64`, `.tar.gz`
- `linux-x64`, `.tar.gz`
- `windows-arm64`, `.zip`
- `windows-x64`, `.zip`

The program contains everything that built-in agents need, and starts a copy of itself for each instance. It ignores the `.env` files and the `bunfig.toml` of your project.

## Options for all commands

| Option              | Description                                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `--workspace <dir>` | The folder of the workspace. Without it, `ATELIER_WORKSPACE` applies, and then `.atelier`                                        |
| `--initiative <id>` | Read or change this initiative instead of the open one. `listen` and `controller` always need it                                 |
| `--verbose`         | Print what is listed or saved completely. Without it, a list has one line for each entry, and saving prints a short confirmation |
| `--format json`     | Print JSON instead of text, for a script. See [Output](#output)                                                                  |
| `--no-limit`        | Print a list completely                                                                                                          |
| `--from <n>`        | Start a list at this entry                                                                                                       |
| `--agent <name>`    | Say which agent runs the command, for example `claude-code`. Atelier shows this name next to yours, as not checked               |
| `--help`, `-h`      | List all commands. After the id of a Playbook or an extension, list what it adds                                                 |
| `--skill`           | Print the instructions for agents. With `--workspace`, those of its Playbooks and extensions are included                        |
| `--version`, `-V`   | Print the version                                                                                                                |

Commands that do not belong to one initiative refuse `--initiative`: `serve` without `--export`, `init`, `initiative list`, `initiative create`, `initiative open`, `playbook list`, and the `auth` commands. `finish` and `signal renew` refuse it as well, because the claim says which initiative it is.

An unknown command fails and points to `atelier --help` and `atelier --skill`.

If the data of the workspace is older than Atelier, every command that opens it stops with exit code 1 and prints instructions for your coding agent. See [Upgrade a workspace](../how-to/upgrade-a-workspace.md).

## The server has to run

Commands, including `listen` and `export`, work through the server of their workspace. Start it with `atelier serve`, and leave it running. A command finds it by itself, also on another port than 4173, and only uses the one of its own workspace. A Git worktree or a second clone has a workspace of its own, so it needs its own server.

These work without it: `serve`, `drift --without-server`, `init` before there is a workspace, `recovery activate`, `--version`, `--skill` without `--workspace`, and `--help` of the commands of Atelier. `controller` and `listen` wait for the server.

A command never runs the code of extensions itself. The server does, once you [allowed](../how-to/extend-atelier.md#allow-an-extension) them in the browser. So `init` then takes only a Playbook that comes with Atelier or has a `playbook.yaml`. With any other, start the server first.

Apart from `listen`, which [waits](#browser-and-signals), a command stops, and changes nothing, in these cases:

- No server runs for the workspace, or the command cannot connect to it. It says how to start one. If the data is older or newer than Atelier, or cannot be read, it says that instead.
- The server runs other code, for example after an update of Atelier, or because `server.ts` of an extension, or something that it imports, changed since it was loaded. The command says what to restart. This also counts for `finish` and the `signal` commands.

If the connection breaks while a command runs, it says that it does not know whether it saved. Read what it was about before you run it again.

A command reads a file that `--json` names itself, relative to its own folder. Operations of extensions run in the server, with its folder, environment, and terminal. If the server could not load an extension, or one waits until you allow it, each command says which one and why.

A command connects to the server directly, also if `HTTP_PROXY` is set. See [Let `atelier` through a sandbox](../how-to/run-agents.md#let-atelier-through-a-sandbox) for agents that cannot connect.

## Output

Commands print short text, which a person or a model reads. It has the ids and revisions that the next command needs:

```text
$ atelier page patch retry-once --find "once" --replace "one time"
Saved page:retry-once. revision: 1f0c9a7b2d4e6f81. Edits applied: 1
```

**This changed after version 0.2.0.** Up to that version, most commands printed JSON without an option. A script that reads the output needs `--format json` now, also for commands that save something, such as `finish` and `signal renew`. With it, every command prints the JSON that it printed before.

These print JSON also without the option:

- `listen`, because a program waits for it and reads its fields.
- `<id> record get`, because you change the data and send it back with `--if-revision`. The revision is next to the data.
- `operation describe`, and `--help` of an operation, which describe the input and the result as JSON Schema.
- An operation of a Playbook or an extension that does not say how its result looks as text.

A list that is longer than 350 lines or 10 KB shows its first entries, and says how many there are and how to get the rest: `--from <n>` starts at an entry, and `--no-limit` prints all of them. Some commands can also list less, such as `outline --phase` or `record list --match`. `--no-limit` also works for `search`, which shows 40 places without it. A page or a record that you ask for is always complete. `--format json` has no limit of its own.

Errors go to the error output, and the command ends with exit code 1. This includes the conflicts of an operation that prints text.

## Commands of Core

These work with every Playbook.

### Browser and signals

| Command                      | What it does                                                                                                                                    | Options                                                                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `serve`                      | Start the server                                                                                                                                | `--port`, `--bootstrap-token`, `--new-signing-key`, `--public-address`, `--listen-address`, `--export`, `--allow-extensions`, `--self-dev` |
| `listen`                     | Wait for signals of an initiative, claim them, and print them as JSON                                                                           | `--agent`, `--initiative`, `--name`, `--role`, `--target workspace\|self-dev`, `--once`, `--claim-for`                                     |
| `finish <task-id>...`        | Save the result of one or more tasks                                                                                                            | `--claim`, `--as done\|failed\|skipped`, `--summary`, `--next`, `--check`, `--about`, `--waits-for`                                        |
| `signal finish <signal-id>`  | Mark everything that is left in a signal as done                                                                                                | `--summary`, `--claim`                                                                                                                     |
| `signal renew <signal-id>`   | Extend a claim, also one that ran out if no other agent has the work yet                                                                        | `--claim`, `--claim-for`                                                                                                                   |
| `signal release <signal-id>` | Give a claimed signal back, so that another agent can take it                                                                                   | `--claim`                                                                                                                                  |
| `result list [<origin-id>]`  | Print one line for each task origin, such as a plan step. With one, only those that it depends on, that depend on it, or that somebody works on |                                                                                                                                            |
| `result get <origin-id>`     | Print what came of a task origin, such as a plan step, or what it changed                                                                       | `--changes`, `--file`                                                                                                                      |

`serve` listens on `127.0.0.1` and `[::1]`, and refuses requests from other websites. Everybody signs in. See [Sign in](../how-to/sign-in.md). With `--self-dev`, it builds the browser code from the source of Atelier, and saving a file under `src/` rebuilds it. Open tabs take the new code [without loading the page again](../explanation/architecture.md#what-the-browser-does-with-a-change).

The first time, `serve` prints a link that signs you in as an admin. It works once, in the next 10 minutes. If it does not run in a terminal, for example because an agent started it, it opens the link in your browser and does not print it. Later it gives no link, because your browser is signed in.

- `--bootstrap-token` gives a new link, for example if you lost the key of your browser.
- `--new-signing-key` makes a new signing key if the old one is lost. All keys in every workspace of your user end. It only works in a terminal.

`serve` prints its browser address. Without `--port`, it tries port 4173, then the next port that is free on both addresses. With `--port`, it fails if the requested port is taken. Only one server can serve a workspace at a time.

- `--public-address <address>` is where a proxy makes the server available to other machines. It starts with `https://` and has no path. Atelier then accepts requests to it, and uses it in every link. The port is 4173 unless you give another one.
- `--listen-address <ip>` is one more address to listen on, for a proxy on another machine. It only works together with `--public-address`.

See [Reach Atelier from other machines](../how-to/reach-atelier-from-other-machines.md).

`serve --export <dir>` starts no server. It writes the [website of an initiative](../how-to/export-static-site.md) to the folder and stops, without a key. It takes `--initiative`. If the workspace has an extension that nobody allowed on this machine, it stops and names it. `--allow-extensions` runs all of them for this export, and saves no answer.

`serve` needs a home folder for your user, where Atelier keeps what you allowed. In a container whose user the system does not know, it stops and says so. `init`, `serve --export`, and `drift --without-server` also work there.

`listen` has these options:

- `--agent` says who listens, for example `claude-code`. The id has lowercase letters, digits, dots, and hyphens, and it cannot be the name of a role.
- `--initiative` is the initiative whose work the agent gets. If it is not here, because the workspace is still empty or you switched to another branch, the listener says so and waits for it.
- `--name` is what the browser shows. Without it, that is the id.
- `--role` is a role that the agent takes, such as `hyperagentic.reviewer`. `atelier role list` shows the ids. Repeat it for several. Without it, the agent takes all of them.
- `--shared` lets other people send the agent work by choosing it. Without it, only you can. If you change this in the UI, your choice there counts until the command says something else than before.
- `--once` ends the command after one signal.
- `--claim-for` sets how many minutes a claim lasts. Without it, that is 30. When a claim runs out, the work is offered again.

The listener asks the server for work, and reads and saves no files itself. Instead of stopping, it waits, and says why:

- No server runs for the workspace, or it cannot connect to it. It says how to start one, and goes on once the server answers, also after a restart.
- The Atelier server runs older code, or `server.ts` of an extension, or something that it imports, changed since the server loaded it. It goes on after the restart.
- The server and the listener come from two different copies of the same version of Atelier, so neither is older. It names both folders, and goes on once both run from the same one.

If the listener itself is older than the server, it takes no more signals, says to start it again, and ends with exit code 1. An extension that could not be loaded, or that nobody allowed yet, does not make it wait, so that an agent can get the task to fix it. Only the work of an initiative whose Playbook is not loaded is held back, until the server was restarted with the fix. If the connection breaks while it claims work, it asks again, and gets the same claim.

`finish` needs either `--as` with a `--summary`, or `--waits-for`:

- `--next` tells the agent that continues what it should know.
- `--check <number>=passed|failed|not-run` reports the result of one of the checks of the task. The embedded Playbook adds this option, and a Playbook with [result fields](../how-to/extend-atelier.md#say-more-in-a-result) can add its own. Repeat it for each. You can add a note, such as `--check "2=failed: two tests fail"`. A task cannot be done if a check failed or has no result. If you could not run one, say why: `--check "2=not-run: it needs a login"`.
- `--about <origin-id>` names an earlier task origin, such as a step of a plan, that has to be done again, together with `--as failed`.
- `--waits-for <collection>/<id>` lets the task wait for a record, such as `questions/which-database`. Repeat it for several. The task comes back when all of them are settled.

### Say what you work on

Each task keeps who sent it. An agent that sends more work, for example by starting a grilling, adds `--task <task-id>` with the task that it works on. Repeat it for several. The new task then also carries whoever sent the first one, and runs only while all of them may send work. Without the option, the variable `ATELIER_TASK` counts, with commas between the ids. The shell of a built-in agent has it already. An id that does not exist stops the command.

`listen` prints the option to use in `nextStep.sendMore`. See [Work that waits for a sender](../how-to/send-waiting-work.md#send-or-cancel-work-that-waits-for-a-sender).

### Access of the command line

Commands need a key. An agent and you use the same one in a folder. `init`, `serve`, `recovery`, `drift --without-server`, and `--help` need none.

| Command                       | What it does                                                                                                                                         | Options         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `auth request`                | Print a code and wait until you type it at `/allow` in the browser. For the server of the workspace on this machine                                  |                 |
| `auth request-from <address>` | The same for a server elsewhere                                                                                                                      |                 |
| `auth login <address>`        | Save a key that you made in the browser. It asks for the key, or reads it from its input. Write the public key with `=`, as in `--public-key=<text>` | `--public-key`  |
| `auth whoami`                 | Print whose key the folder uses, its permissions, its initiatives, and when it ends                                                                  | `--format json` |
| `auth logout`                 | End the key of the folder, also for all other folders that use it                                                                                    |                 |

The action has to follow `auth` directly, because the rules of a sandbox see only how a command starts. A code works once, for 10 minutes. If this machine has a key for the server that works, `auth request` only lets the folder use it, and prints no code.

There is one key for each server, and it works in one workspace. The password store of your system keeps it. Where there is none, it is in `logins.json` in the configuration folder of your user, which only you can read. If a password store is there but does not open, the command stops. The configuration folder is `~/.config/atelier`, or `AppData\Roaming\atelier` on Windows. It comes from your account, and no variable changes it.

A command sends its key, and everything else, only after the server signed a random text with the signing key that your key is from. Except for a server on this machine, it only uses `https`.

`ATELIER_KEY`, `ATELIER_ADDRESS`, and `ATELIER_PUBLIC_KEY` win over every saved key, for example [in a container](../how-to/run-in-a-container.md). [Permissions and keys](permissions-and-keys.md#variables) lists all variables, and [what each command needs](permissions-and-keys.md#what-each-command-needs).

`controller` does not use the key of the command line. It asks for one of its own with a code, which only an admin can allow, and saves it in the password store of your system. On a machine without a password store, make a key for a controller in the browser and set it as `ATELIER_CONTROLLER_KEY`. With a password store, `controller` ignores this variable.

### Initiatives

| Command             | What it does                                                                                    | Options                                   |
| ------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `init`              | Create the first initiative of a workspace                                                      | `--title`, `--id`, `--goal`, `--playbook` |
| `initiative create` | Create another one                                                                              | `--title`, `--id`, `--goal`, `--playbook` |
| `initiative list`   | List all initiatives, and those that cannot be used, with the reason                            |                                           |
| `initiative get`    | Print a summary of the initiative. With `--format json`, everything about it, which can be long |                                           |
| `initiative open`   | Open another one. Commands without `--initiative` and a new browser tab then use it             | `--id`                                    |
| `initiative update` | Change the title, the goal, or which phases are on                                              | `--title`, `--goal`, `--phases p1,p2`     |
| `playbook list`     | List the Playbooks that an initiative can use                                                   |                                           |

The id of an initiative is the name of its folder. It has lowercase letters, digits, and single hyphens between them, and at most 50 characters. Without `--id`, it is made from the title. If another initiative has that id, the command fails, and you choose one with `--id`. A new title does not change the id.

The first initiative also creates `.atelier/.gitattributes`, so that Git keeps the line ends of the workspace as they are. Commit it with the rest. A workspace from an older version does not need one: Atelier treats the line ends of Windows and those of other systems as the same.

In a workspace without an initiative, you can start the server and a listener, list initiatives and Playbooks, and create an initiative. All other commands fail there, and nothing creates an initiative by itself.

### Pages

| Command                    | What it does                                                                     | Options                                                                                                                                                |
| -------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `outline`                  | Print a short map of the initiative: phases, pages, and numbers of records       | `--phase`                                                                                                                                              |
| `page list`                | List the pages                                                                   | `--phase`                                                                                                                                              |
| `page get <slug>`          | Print one page completely, with its revision                                     | `--no-guidance`                                                                                                                                        |
| `page upsert`              | Create a page, or change the one with this slug                                  | `--slug`, `--phase`, `--title`, `--type`, `--order`, `--parent`, `--depends-on a,b`, `--summary`, `--body`, `--if-revision`                            |
| `page patch <slug>`        | Change a part of a page                                                          | `--find` and `--replace`, `--section` and `--replace`, `--append`, `--json`, `--if-revision`                                                           |
| `page delete <slug>...`    | Delete pages for good, with what only belongs to them                            | `--chain` (also the pages that belong to them), `--basis`, `--preview` (only list what would happen), `--if-revision` (only if that is still the same) |
| `page archive [<slug>...]` | Move pages with their groups into a new iteration, or everything that is settled | `--keep`, `--summary`, `--reason`, `--basis`                                                                                                           |
| `page unarchive <slug>...` | Bring archived pages back, with their groups                                     | `--basis`                                                                                                                                              |
| `page scaffold`            | Create the pages that the templates of the Playbook suggest                      | `--phase`                                                                                                                                              |

`page patch <slug> --section <heading> --replace <text>` replaces the text under a heading. Add `--append` to keep that text and add to it. With `--json`, pass a list of edits that are applied together: `{"find": "...", "replace": "..."}`, `{"section": "...", "body": "..."}`, or `{"section": "...", "append": "..."}`.

Reading and saving a page or a record prints its `revision`. Pass it with `--if-revision` when you save, and the command fails if somebody else changed the content in between.

`page upsert` always needs `--slug`, `--phase`, and `--title`. If the page exists, it keeps everything that you leave out, such as its text. Pass an empty value to clear something, for example `--body ""` or `--depends-on ""`.

### Pages and records

| Command             | What it does                                                                                                                                                 | Options                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `artifact get <id>` | Print a page or a record with what it builds on, what builds on it, and its comments                                                                         |                                                                                                              |
| `drift`             | List drifted pages and records                                                                                                                               | `--all`, `--without-server`                                                                                  |
| `reconcile`         | Confirm that drifted pages and records were checked and fit                                                                                                  | `--id id1,id2`                                                                                               |
| `validate`          | Find broken links and placeholders, cycles, wrong Mermaid syntax, comments about something that was deleted, and what the rules of the Playbook do not allow | `--strict`                                                                                                   |
| `search <query>`    | Search pages, records, comments, iterations, and the documentation in `docs/` of the project                                                                 | `--scope all\|docs\|workspace`, `--path`, `--phase`, `--page`, `--tree`, `--collection`, `--kind`, `--limit` |

The id of an artifact is `page:<slug>` or `record:<collection>:<id>`.

Saving a page or a record does not clear its drifted mark. Run `reconcile` after you checked it, or use an operation that does this. Without `--id`, `reconcile` confirms everything, so only do that if you checked everything. Passing an empty `--id` (such as `--id ""`) is refused, as are empty `--phases` and `--kind` lists.

`drift --without-server` reads the files itself, and needs no key. Use it for a copy of a workspace, such as the one from before an upgrade. It runs the code of an extension only if somebody allowed the same code on this machine, for any workspace. Otherwise it names the extension, and leaves out what depends on it.

`reconcile` leaves out the records of the collections that the Playbook excludes from it. In the embedded Playbook these are the grillings, of plans and of other pages: only the next round of a grilling, or a new grilling of the page, clears their mark. Without `--id` they stay drifted. If `--id` names one, the command says why and reconciles nothing. The dialog **Reconcile** in the browser leaves them out too, and does not count them.

`validate` ends with exit code 1 if it finds an error, and with `--strict` also for a warning.

If a file changed after Atelier prepared a multi-file save, validation names the files that already have the new contents, the files still pending, and the files that changed. Atelier leaves them as they are and saves the prepared change under `.atelier/.local/unfinished/`. Compare the current files with the saved contents, then delete the saved change file after you resolve it. A change saved by a version Atelier cannot read is also kept there.

### Operations

An operation does a complete piece of work in one call. Everything is checked before the first change is saved. These commands are for the operations of Core. Those of a Playbook or an extension are in its own command.

| Command                     | What it does                                  | Options                 |
| --------------------------- | --------------------------------------------- | ----------------------- |
| `operation list`            | List the operations of Core                   |                         |
| `operation describe <name>` | Print its input and its result as JSON Schema |                         |
| `operation run <name>`      | Run it                                        | `--json <path-or-json>` |

Core has one, `apply-change-set`, which edits several pages and records together. If the result contains `conflicts`, nothing was saved and the command fails. Each conflict names the page or the record and, if it changed, its current revision.

### Iterations and export

| Command                    | What it does                                                                                      | Options   |
| -------------------------- | ------------------------------------------------------------------------------------------------- | --------- |
| `iteration list`           | List the iterations                                                                               |           |
| `iteration unarchive <id>` | Bring all pages of an iteration back                                                              | `--basis` |
| `export`                   | Write a [website](../how-to/export-static-site.md) that shows the initiative and cannot change it | `--out`   |

`page archive` moves the pages that you name into a new iteration, and everything that is settled if you name none. Pages that the Playbook groups together, such as a [chain](../explanation/architecture.md#the-chain-of-a-problem), move together. A page that something else still needs stays, and the iteration gets a copy of it. You can use `--keep` and `--reason` several times:

- `--keep <slug>` names a settled page that stays, together with the pages that belong to it.
- `--reason <slug>=<text>` says why a chain or a page is archived although something is missing. Each one that is not ready needs its own, and you need the permission `decide`. If one is missing, the command changes nothing and lists what is missing where.
- `--basis <json>` says where the user decided that, in the same form as the `approval` of a decision. Without it, a command is refused if something is not ready.

```sh
atelier page archive --summary "Payments" --keep login-is-slow
atelier page archive old-export --reason old-export="Nobody uses it any more" --basis '{"kind": "quote", "quote": "Drop the old export"}'
```

`page unarchive` brings pages back from the newest iteration that they left with, together with the pages that belong to them. `iteration unarchive` does this for everything in an iteration. Both change nothing if another page has one of the slugs now. If something was archived with a reason, they need `--basis` and the permission `decide`, and the reason is gone afterwards. The plan stays in the iteration. An iteration without anything left is deleted, unless it has the plan of a page that came back.

```sh
atelier page unarchive old-export --basis '{"kind": "quote", "quote": "We need the export again"}'
```

### Agents

[How built-in agents behave](built-in-agents.md) explains what the settings mean.

| Command                          | What it does                                                                                | Options                  |
| -------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------ |
| `controller`                     | Run the built-in agents of one initiative until you press Ctrl+C                            | `--initiative`, `--port` |
| `role list`                      | List the roles                                                                              |                          |
| `role tools [<role>,...\|all]`   | List the skills, MCP servers, tools, and extensions of Pi of roles                          |                          |
| `role set-tools <role>,...\|all` | Turn them on or off                                                                         | `--disable`, `--enable`  |
| `agent list`                     | List the external agents that listen or have listened, with their roles, and whose they are |                          |

The names are `skill:<skill>`, `mcp:<server>`, `mcp:<server>/<tool>`, and `extension:<name>`, and a `*` matches anything. [Extensions of Pi](built-in-agents.md#extensions-of-pi) are saved only for you, and a `*` turns one on only in a name that starts with `extension:`. What you disable applies first, so this lets the researcher only read from a server called `docs`:

```sh
atelier role set-tools hyperagentic.researcher --disable mcp:docs --enable "mcp:docs/get_*"
```

If a name matches nothing, the command changes nothing and fails.

### Crash recovery

Once recovery is active in a workspace, Atelier writes a change of several files into `.local/unfinished-change.json` before it replaces the files. If a process is killed or the power goes out, the server, or the next program that saves in the workspace, finishes the change.

If a disk error interrupts replacement, fix the error, and then run an Atelier command while the server runs, or restart the server, to finish the save. Keep `.local/unfinished-change.json` for this. Once Atelier sets a conflict aside under `.local/unfinished/`, run `atelier validate` to see which files were saved, which are pending, and which no longer match. Compare them with the saved contents before removing the file from `unfinished/`.

| Command             | What it does                                       | Options                       |
| ------------------- | -------------------------------------------------- | ----------------------------- |
| `recovery activate` | Turn recovery on for a workspace from this machine | `--stop`, `--wait`, `--force` |

A new workspace has recovery from the first change. For one that an earlier version used, see [Turn on crash recovery](../how-to/upgrade-a-workspace.md#turn-on-crash-recovery). An earlier version that still runs would write without looking for an unfinished change, so the command refuses while other Atelier processes use the workspace, and it names them.

- `--stop` pauses new work, waits for built-in agents to finish their tasks, waits for the process that is saving, and stops the others.
- `--wait <minutes>` is how long it waits for built-in agents. The default is 60.
- `--force` says that you stopped everything yourself. You need it if Atelier cannot list the processes, or if it names a program that it cannot read. On Windows, that is one that belongs to somebody else or runs as administrator. The command still refuses if it finds a process that uses the workspace.

`serve` turns recovery on by itself if no other Atelier process uses the workspace. It does not do this with `--self-dev`, or under `bun --watch`.

## Commands of Playbooks and extensions

Each Playbook and each extension has a command with its id. It reaches everything that the Playbook or the extension registers:

| Command                                | What it does                                                                            | Options                                          |
| -------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `<id> --help`                          | List its collections, operations, phases, and commands                                  |                                                  |
| `<id> record list <collection>`        | List the records of a collection                                                        | `--phase`, `--match <text>`                      |
| `<id> record get <collection> <id>`    | Print one record as JSON, with its revision                                             |                                                  |
| `<id> record upsert <collection>`      | Create or replace a record                                                              | `--id`, `--json <path-or-json>`, `--if-revision` |
| `<id> record delete <collection> <id>` | Delete a record                                                                         |                                                  |
| `<id> template list`                   | List its page templates                                                                 |                                                  |
| `<id> phase list`                      | List its phases                                                                         |                                                  |
| `<id> <operation>`                     | Run one of its operations. With `--help`, print its input and its result as JSON Schema | `--json <path-or-json>`                          |

`--match` lists only the records with this text in their id or data.

The command fails if the initiative uses another Playbook, and names the right one. The command of an extension that adds to a Playbook works in every initiative that uses this Playbook.

### The embedded Playbook

Its id is `hyperagentic`, so its commands start with `atelier hyperagentic`.

Its collections are `decisions`, `chains`, `questions`, `grillings`, `glossary`, `diagrams`, `sources`, `plan`, `measures`, `report`, and `tests`. `plan`, `report`, and `tests` have only one record, so you can leave out its id: `atelier hyperagentic record get plan`.

| Operation               | What it does                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `incorporate-decision`  | Apply an accepted decision to the pages that you list, link them to it, and reconcile them with this decision only  |
| `request-decision-task` | Send a task to apply an accepted decision, or with `earlierOnly` only to correct pages with an earlier version      |
| `list-chains`           | List the chain of each problem: its pages, the steps of the plan, and what is missing first. It needs no `--json`   |
| `start-grilling`        | Start to grill a page in rounds                                                                                     |
| `save-grilling-round`   | Save what a round found, ask its questions, and send the next round                                                 |
| `continue-grilling`     | Send the next round once all questions have an answer. The browser does this itself                                 |
| `stop-grilling`         | Stop the grilling of a page                                                                                         |
| `update-impact`         | Ask agents for new results of an impact page, one task for each measure with a prompt                               |
| `record-result`         | Add a result to a measure, with its evidence, or say why there is none                                              |
| `import-tests`          | Save what a run of all tests found out: each test with its time, and which code they run                            |
| `describe-tests`        | Say what the tests of a file protect, in which layer of the test pyramid they are, and why no lower one can show it |
| `show-tests`            | Show the test pyramid, what each layer costs, and what to look at. It needs no `--json`                             |
| `request-tests-task`    | Send a task to run all tests, and to fill the view **Tests** or bring it up to date. It needs no `--json`           |

#### Measures and results

A measure is a record in `measures`. It belongs to an impact page:

| Field       | What it says                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page`      | The slug of the impact page                                                                                                                                                       |
| `name`      | What somebody can find out                                                                                                                                                        |
| `goal`      | A number: `{"kind": "number", "compare": "at-most", "value": 10, "unit": "KB"}`, with `at-most` or `at-least`. Or a text: `{"kind": "text", "text": "Nobody asks how to export"}` |
| `prompt`    | How an agent finds it. Optional                                                                                                                                                   |
| `agent`     | Who measures it. Without it, Atelier chooses                                                                                                                                      |
| `notBefore` | A day such as `2027-02-01`. Earlier results do not count                                                                                                                          |
| `results`   | What was found so far. Only `record-result` adds to it, so leave it out if you change something else                                                                              |

```sh
atelier hyperagentic record upsert measures --id complaints --json '{"page": "fewer-complaints", "name": "Complaints", "goal": {"kind": "number", "compare": "at-most", "value": 0, "unit": "a week"}}'
atelier hyperagentic update-impact --json '{"page": "fewer-complaints"}'
atelier hyperagentic record-result --json '{"measure": "complaints", "value": 1, "unit": "a week", "evidence": "Ticket 4711, from Monday"}'
```

`update-impact` sends one task for each measure with a `prompt`. `"measures": ["complaints"]` limits it to these, and `agent` names who gets them. `record-result` adds a result. For a goal with a text, it also needs `"met": true` or `"met": false`. If nobody could find it out, pass `reason` instead of `value`.

[Measure whether your work helped](../how-to/measure-impact.md) shows how to use them.

#### Tests

`import-tests` takes the result of all tests in a form that does not depend on a test program, so an agent converts the report of yours, such as JUnit. With `--help`, it prints this form. A new run replaces the old one. What `describe-tests` saved about a file stays, and a file that did not run is removed.

[See whether your tests are healthy](../how-to/check-the-health-of-your-tests.md) has the steps.

#### Decisions

A new decision without an `--id` gets one from its title: "Retry a payment twice" becomes `retry-a-payment-twice`. If a decision has that id already, the command fails, and you choose another one with `--id`. The id stays when the title changes.

A new decision has the status `proposed`. Saving it as `accepted` needs an `approval` that links to a comment from you, a question you answered, or a quote of your message. Changing the verdict of an accepted decision needs a new approval. You can also accept a decision in the browser. Atelier cannot check a quote, or an answer that was given through the CLI, so the browser marks those for you to judge. Decisions that were accepted before this rule stay accepted. You can confirm any of these in the browser.

Saving a decision sends no task. If you change its verdict while a task applies it, that task is closed, and the pages that it already reached keep the earlier version. These commands send new work:

| Command                                                                                         | What it sends                                                                                                      |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `atelier hyperagentic request-decision-task --json '{"decision": "<id>"}'`                      | A task to update all pages that the decision affects. It names the pages that can still contain an earlier version |
| `atelier hyperagentic request-decision-task --json '{"decision": "<id>", "earlierOnly": true}'` | A task to correct only those pages. It sends nothing and says so if there are none                                 |

A page counts as long as the work that wrote it was stopped, it is still drifted because of the decision, and nobody has applied a later version to it or reconciled it since. In the browser, **Accept** sends the second kind of task and **Accept and apply** the first. The card of a decision names the pages, and [has a button](built-in-agents.md#work-of-the-embedded-playbook) if the task was not sent or did not get done.

If a decision no longer applies, save it with the status `replaced` and `"replacement": {"by": ["<decision-id>"], "approval": {...}}`, or with a `reason` instead of `by`.

`validate` warns about an accepted decision that no page links to. Link it with `incorporate-decision`, or save it with `"affectsNoPage": true` and give the reason in its rationale. A decision that only belongs to an iteration causes no warning.
