# Agent instructions

## Project docs

Read the documentation before changing the repository. Keep this file short, and put project rules in the pages it links to.

- [Documentation index](docs/README.md) lists the guides, references, and explanations for users and maintainers.
- [Code organization](docs/maintainers/reference/code-organization.md) says where code belongs, the Core and Playbook boundaries, the layers, and the checks to run.
- [How Atelier works](docs/user/explanation/architecture.md) explains Core, the embedded Playbook, extensions, signals, drift, and upgrades.
- [Extend Atelier](docs/user/how-to/extend-atelier.md) describes the public contract for Playbooks and extensions.
- [Releasing Atelier](docs/maintainers/how-to/releasing.md) has the release process and the full verification list.
- [Glossary](docs/user/reference/glossary.md) is the vocabulary and ownership map.

## Dotenv safety

Never read, inspect, print, or place the contents of real `.env` files into model context. This includes all filename variants and nested files. Do not expose their contents in tool output, logs, diffs, or generated context. Applications and deterministic scripts may read them without exposing their contents.

## Answers about the workspace

Write anything that belongs to the Atelier workspace there by default, and not in the chat. This includes findings, comparisons, proposals, explanations of its content, and questions for the user. Update the page or record that it is about, or create one if none fits.

Then say in the chat only where the user can find it, with a link, and what they should do next in Atelier. Do not repeat the content. Answer in the chat if the user asks for that.

## Processes in Herdr

If `HERDR_ENV` is `1`, look for a tab named "Software Atelier Processes" in your Herdr workspace, and create it if it does not exist. It is yours to manage: start, stop, and restart what runs there when needed, without asking. Run `herdr --skill` to learn the commands.

Each process has its own pane with this label:

| Pane         | Command                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `web app`    | `bun run dev:self`                                                                                                            |
| `controller` | `bun run atelier controller --initiative <id>`                                                                                |
| `listener`   | `bun run atelier listen --agent claude-code --name "Claude Code" --initiative <id> --workspace .atelier --once \| tee <file>` |

- Find the panes by tab name and label, because their IDs change. Create the ones that are missing.
- Start the web app first. It restarts by itself when the code changes, but the controller and the listener do not. Restart those when code that they use has changed. The listener waits while the web app is away, and ends if it is older than the web app: then start it again.
- Check that no agent is working before you stop the controller.
- Give the listener your own name with `--agent`, such as `claude-code` for Claude Code.
- Start the listener without `--target`, so that it gets both workspace and Self-Dev signals. While the controller runs, the built-in agents take the ones that they can handle, and the listener gets the rest and what the user chose it for.
- Keep one listener running. It ends after each signal, so watch its file in the background, start it again, and then handle the signal.
- Keep the output of each process visible in its pane, so that the user can follow the logs. If you also need it in a file, use `tee` instead of redirecting it.
- Only manage this tab. Leave other tabs and panes alone.
