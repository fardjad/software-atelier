# Agent instructions

## Dotenv safety

Never read, inspect, print, or place the contents of real `.env` files into model context. This includes all filename variants and nested files. Do not expose their contents in tool output, logs, diffs, or generated context. Applications and deterministic scripts may read them without exposing their contents.

## Processes in Herdr

If `HERDR_ENV` is `1`, look for a tab named "Software Atelier Processes" in your Herdr workspace, and create it if it does not exist. It is yours to manage: start, stop, and restart what runs there when needed, without asking. Run `herdr --skill` to learn the commands.

Each process has its own pane with this label:

| Pane         | Command                                                               |
| ------------ | --------------------------------------------------------------------- |
| `web app`    | `bun run dev:self`                                                    |
| `controller` | `bun run atelier controller --initiative <id>`                        |
| `listener`   | `bun run src/bin.ts listen --workspace .atelier --once \| tee <file>` |

- Find the panes by tab name and label, because their IDs change. Create the ones that are missing.
- Start the web app first. It restarts by itself when the code changes, but the controller and the listener do not. Restart those when code that they use has changed.
- Check that no agent is working before you stop the controller.
- Start the listener without `--target`, so that it gets both workspace and Self-Dev signals. While the controller runs, the built-in agents take the ones that they can handle, and the listener gets the rest.
- Keep one listener running. It ends after each signal, so watch its file in the background, start it again, and then handle the signal.
- Keep the output of each process visible in its pane, so that the user can follow the logs. If you also need it in a file, use `tee` instead of redirecting it.
- Only manage this tab. Leave other tabs and panes alone.
