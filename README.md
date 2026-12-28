# Software Atelier

Atelier is a workspace in the browser where you and your coding agents plan software, decide, and review what was built. You comment on pages, answer questions, and execute plans. Agents get this as signals through a CLI, and their results appear where you asked for them. Everything is saved as files in the `.atelier/` folder of your project, so it can be shared through Git. Your code stays the source of truth.

You can look at [the workspace of Atelier itself](https://fardjad.github.io/software-atelier/), as a website that cannot be changed.

## Install

```bash
# mise (standalone program from GitHub Releases)
mise use -g github:fardjad/software-atelier

# or Bun, which also lets you use Atelier as a library
bun add -g software-atelier
```

[GitHub Releases](https://github.com/fardjad/software-atelier/releases) also has the programs for macOS, Linux, and Windows (`arm64` and `x64`).

## Quick start

1. Start the web app in your project:

   ```bash
   atelier serve
   ```

2. Open `http://localhost:4173` and create your first initiative, which is one larger effort such as a new product or feature.
3. Open **Agents**, copy the prompt under **Connect an agent**, and give it to your coding agent, such as Claude Code. Atelier also has [agents of its own](docs/user/how-to/run-agents.md), which you use with a key for a model service.
4. Select a sentence on a page, write a comment, and send it.

The [tutorial](docs/user/tutorials/getting-started.md) explains these steps.

Atelier is for local use only and has no login. Read [the known limitations](SECURITY.md#local-use-only) before you run it on a shared machine or behind a proxy.

## Documentation

- [Getting started](docs/user/tutorials/getting-started.md)
- [Run built-in agents](docs/user/how-to/run-agents.md)
- [Upgrade a workspace](docs/user/how-to/upgrade-a-workspace.md) after an update of Atelier
- [Extend Atelier](docs/user/how-to/extend-atelier.md) with a Playbook, a view, or an operation of your own
- [All commands](docs/user/reference/cli.md)
- [Glossary](docs/user/reference/glossary.md)

The [index](docs/README.md) lists everything, also for maintainers.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
