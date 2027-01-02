# Run Atelier while you work on it

This repository is a project with an Atelier workspace of its own, in `.atelier/`. So you run Atelier while you change it.

## Processes in Herdr

If `HERDR_ENV` is `1`, look for a tab named "Software Atelier Processes" in your Herdr workspace, and create it if it does not exist. It is yours to manage: start, stop, and restart what runs there when needed, without asking. Run `herdr --skill` to learn the commands.

Each process has its own pane with this label:

| Pane         | Command                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `server`     | `bun run dev:self`                                                                                                            |
| `controller` | `bun run atelier controller --initiative <id>`                                                                                |
| `listener`   | `bun run atelier listen --agent claude-code --name "Claude Code" --initiative <id> --workspace .atelier --once \| tee <file>` |

- Find the panes by tab name and label, because their IDs change. Create the ones that are missing.
- Start the server first. It restarts by itself when the code changes, but the controller and the listener do not. Restart those when code that they use has changed. The listener waits while the server is away, and ends if it is older than the server: then start it again.
- Everything signs in. The first time, the server prints a link in its pane, which is for the user: ask them to open it, and do not open or copy it yourself. The controller prints a code, and `bun run atelier auth request --workspace .atelier` prints one for the listener and all commands. Show the user each code. They type it at `/allow` in the browser. Afterwards, a restart asks for nothing.
- Check that no agent is working before you stop the controller.
- Give the listener your own name with `--agent`, such as `claude-code` for Claude Code.
- Start the listener without `--target`, so that it gets both workspace and Self-Dev signals. While the controller runs, the built-in agents take the ones that they can handle, and the listener gets the rest and what the user chose it for.
- Keep one listener running. It ends after each signal, so watch its file in the background, start it again, and then handle the signal.
- Keep the output of each process visible in its pane, so that the user can follow the logs. If you also need it in a file, use `tee` instead of redirecting it.
- Only manage this tab. Leave other tabs and panes alone.

## While you change the data format

As soon as the code in your working tree expects the data of the workspace in another form, it cannot open the workspace: the server does not start, and commands stop. So before you start such a change, run Atelier from a copy of a commit that works with the data as it is.

1. Make a Git worktree outside the project, in a folder that stays after a restart of the machine, and install its packages:

   ```bash
   git worktree add --detach ~/atelier-known-good <commit>
   cd ~/atelier-known-good
   bun install
   ```

2. Stop the server, the controller, and the listener that run from the working tree.
3. Run the server, the controller, the listener, and every command from the worktree, and name the workspace of the project. In the Herdr panes, too:

   ```bash
   bun --no-env-file --config=/dev/null ~/atelier-known-good/src/bin.ts serve --workspace <project>/.atelier
   bun --no-env-file --config=/dev/null ~/atelier-known-good/src/bin.ts outline --workspace <project>/.atelier
   ```

   On Windows, write `--config=NUL` in PowerShell and in the Command Prompt.

   Do not use `--self-dev` there, because it builds from the source of the worktree. A command from the working tree stops against this server, because it runs other code.

4. Try the new code only on disposable copies of the workspace. Copy `.atelier/`, without `.env` files and without the address of the running server, into a temporary folder. `scripts/try-atelier.ts` builds a program from the working tree that keeps its keys and people in a folder of its own, and not in your account. Use it for the copy, and delete the folder afterwards:

   ```bash
   bun scripts/try-atelier.ts --folder /tmp/atelier-trial
   copy=$(mktemp -d)
   rsync -a --exclude='.env*' --exclude='*.env' --exclude=server.json .atelier "$copy/"
   /tmp/atelier-trial/atelier serve --workspace "$copy/.atelier" --port 0
   ```

   The server prints the upgrade instructions if the copy needs them. Follow them on the copy, as in [Upgrade a workspace](../../user/how-to/upgrade-a-workspace.md), start the server again, and open the link that it prints. Get a key with `/tmp/atelier-trial/atelier auth request --workspace "$copy/.atelier"`, and check the copy with `validate` and `drift`. Name the copy with `--workspace` in every command. A copy is another workspace, so the keys of the original do not work there.

5. When the change is finished, stop what runs from the worktree, upgrade the workspace of the project in the same way, start Atelier from the working tree again, and remove the worktree with `git worktree remove ~/atelier-known-good`.

[Releasing Atelier](releasing.md) says what else a new data version needs.
