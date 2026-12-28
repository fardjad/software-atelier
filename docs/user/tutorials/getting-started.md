# Getting started

This tutorial walks through installing Software Atelier, starting a local workspace, and completing one human-agent signal round trip.

## 1. Install the CLI

Pick one installation method (see the [CLI and installation reference](../reference/cli.md#installation) for all platforms, mise, and library installs):

```bash
# mise (standalone binary, no Bun required)
mise use -g github:fardjad/software-atelier

# or Bun / npm
bun add -g software-atelier
```

Verify the install:

```bash
atelier --version
```

## 2. Start a workspace

From the root of any git repository, start the local web server:

```bash
atelier serve --workspace .atelier --port 4173
```

Open `http://localhost:4173`. The workspace is empty, so Atelier asks for your first initiative, which is one piece of work such as a feature. Enter a title, for example "Payment retries", and press **Create initiative**.

The id `payment-retries` comes from the title. It is the name of the folder in `.atelier/initiatives/`, and commands use it. You can change it in the dialog, but not later. Then the first page opens.

You can also do this in a terminal:

```bash
atelier init --title "Payment retries"
```

## 3. Connect an agent listener

Open **Agents** in the browser, and copy the prompt under **Connect an agent**. Give it to your coding agent in the folder of the repository. It then starts a listener like this one, with the id of your initiative:

```bash
atelier listen --agent claude-code --initiative payment-retries --workspace .atelier --once
```

`--agent` is the name of your agent, which you can choose in the browser. The command blocks until a signal arrives from there.

## 4. Send a signal from the browser

1. Open any page in the browser UI.
2. Highlight a sentence or open the comment box, write a short note, and submit it to the agent.
3. Watch the listener terminal print a JSON payload containing the signal `id`, `claimId`, `mode`, `signalTarget`, and `items[]`.

## 5. Update the workspace and acknowledge

Agents update workspace state through CLI subcommands rather than editing `.atelier/` files by hand. After making the requested change, acknowledge the signal and re-arm the listener:

```bash
atelier finish <task-id> --claim <claim-id> --as done --summary "Updated the problem brief" --workspace .atelier
atelier listen --agent claude-code --initiative <id> --workspace .atelier --once
```

The browser updates over Server-Sent Events (SSE) without a manual refresh.

## Next steps

- Print the embedded agent rules with `atelier --skill`.
- Read [Workspace and signal architecture](../explanation/architecture.md) to understand progressive phases and dependency drift.
- Let Atelier's own agents do the work: [Run built-in agents](../how-to/run-agents.md).
- Publish a read-only snapshot with [Export a static site](../how-to/export-static-site.md).
