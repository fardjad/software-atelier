# Upgrade a workspace

After an update of Atelier, `atelier serve` or another command can stop with this message:

```text
This workspace was saved by an older version of Atelier, so its data has to be upgraded first. Nothing was changed. Give the text below to your coding agent. It has all instructions.
```

The new version stores something in another form, for example a field with a new name. Your coding agent changes the files, because Atelier has no code for this. Any coding agent that can edit files and run commands in your project can do it. The built-in agents cannot, because they need a workspace that opens.

## Do the upgrade

1. Stop the server, the controllers, and the listeners of this workspace. An older version that still runs can damage the new data.
2. If you [forbid your agent to write in `.atelier/`](run-agents.md#keep-an-agent-out-of-the-files-of-the-workspace), allow it until the upgrade is done.
3. Commit or set aside open changes in `.atelier/`, so that you can see in Git what the upgrade changed.
4. Copy the whole text between the two lines, and give it to your coding agent in the folder of the project. The server prints it in its terminal, and also shows it in the browser if it was running already.
5. Answer its questions. It asks which version of Atelier you used last if it cannot find out, and for a name if an initiative is called "Untitled Initiative".
6. When it is finished, look at the changes in Git, start the server, and commit them.

At the end, the agent asks whether it may start the server to check the result, because commands need it, and stops it again. For this, it also needs a key: it shows you a code, which you type at `/allow` in the browser. A command prints the message also while no server runs.

The agent starts with a copy of the whole folder, and tells you where it is. Keep it until everything looks right. To go back, stop everything, replace `.atelier/` with the copy, and use the earlier version of Atelier.

The text has the instructions for all versions in between, so you do not have to install the releases that you skipped. Only a workspace from before 0.2.0 has to be opened with 0.2.0 first. The text says how.

## Sign in after an upgrade from 0.4.0

Version 0.4.0 had no login. After the upgrade, each of these happens once:

1. Start `atelier serve`, and open the link that it prints. It makes you the admin of this workspace on this machine.
2. Allow the extensions of the workspace, if it has any. The browser asks you.
3. Start each controller again, and type its code at `/allow`.
4. Let each agent of your own run `atelier auth request`, and type its code there too. In another Git worktree, which is another workspace, this happens again.
5. Under **Agents**, say again whether you trust the skills and MCP servers of the project. A program that started before you answered does not get them.

What you sent and wrote before counts as yours. Work that waited goes on by itself.

If you let `atelier` through a sandbox, replace your rules with the [new ones](run-agents.md#let-atelier-through-a-sandbox).

## Look at your impact pages after an upgrade from 0.5.0

Measures used to belong to the plan, and one text summed them up for the whole initiative. Now they are on impact pages, next to their problem. Your agent moves what you recorded, also in old iterations, and makes nothing up:

- An iteration with recorded results gets an impact page that says where they are from. Results that belong to no problem stay in the iteration as a text. If nothing was recorded, it says "No impact is defined."
- A goal becomes a number only if the old text says one with a limit. Everything else stays a text.
- It lists what it could not place. Read this list first.

Then open **Chains**. For each problem, say whether it needs an impact page, unless the agent found out. Commands and hooks of the old screen are gone. The [changelog](../../../CHANGELOG.md) names what replaces them.

## Turn on crash recovery

With crash recovery, Atelier finishes a change of several files if a process is killed or the power goes out while it saves. A workspace that an earlier version used on this machine does not have it at once, because a process of that version that still runs could overwrite a half-saved change. Each machine turns it on for itself.

1. Open a terminal of your own, in the folder of the project. Do not let a built-in agent do this, because its controller stops too.
2. Run `atelier recovery activate --stop`. It pauses new work, waits for built-in agents to finish their tasks, and stops the server, the controllers, and the listeners of this workspace.
3. Start them again.

Atelier finds processes that run `atelier`. A program of your own that imports Atelier and saves in the workspace has to be stopped by you. A workspace in a folder that several machines or users share needs everything stopped everywhere first.

### In a script that updates Atelier

A script or a service that installs a new version does the same, in this order:

1. Install the new version. The processes that run keep the old code.
2. Make sure that nothing starts them again for now, for example by stopping their service units.
3. Run `atelier recovery activate --stop --workspace <folder>` with the new version, from a process that no controller started. If it fails, nothing changed, so leave the processes as they are or try again later.
4. Start the server, the controllers, and the listeners, and check that an agent can claim a task.

On Windows, a program that somebody else or an administrator started can hide what it does. If it could be Atelier, the command names it and changes nothing. Stop it if it uses the workspace, and then run the command again with `--force`.

## If other people use the workspace

The data in Git has to be upgraded once. Everybody else pulls the change and updates Atelier. They get a shorter text for the data on their own machine, such as signals and costs, which is not in Git.

Upgrade one branch, and merge it into the others soon. If you switch to a branch that is not upgraded, Atelier stops again. A program that still runs notices it before it writes the next time.

## If you have to enter keys again

The upgrade from 0.2.0 changes the names under which keys and logins are stored in the password store of your system. Your agent does not read them. Enter the key for models and the logins for MCP servers again, under **Agents > Connections**. Connect your own agents again too, with the prompt under **Agents**, because the id of the initiative is new.

## If the workspace is newer

Then the message says that a newer version of Atelier saved it. Somebody else has upgraded it already. Update Atelier, and try again.

Do not change the version numbers in the files to get past one of these messages. Atelier would read the data in the wrong form and save it that way.

## If you write a Playbook

A Playbook has its own version and brings its own instructions. See [Upgrades of the data of a Playbook](extend-atelier.md#upgrades-of-the-data-of-a-playbook).
