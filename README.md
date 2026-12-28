# Software Atelier

Software Atelier is a local HTML workspace and signaling CLI for human-agent software planning, review, and post-build reporting. Workspace state lives in a repo-local `.atelier/` directory while your repository stays the source of truth.

Browse a live, read-only static export of this repository's own workspace on [GitHub Pages](https://fardjad.github.io/software-atelier/).

## Install

```bash
# mise (standalone binary from GitHub Releases)
mise use -g github:fardjad/software-atelier

# Bun / npm (supports workspace extensions and library use)
bun add -g software-atelier
```

Precompiled archives for macOS, Linux, and Windows (`arm64` and `x64`) are also attached to [GitHub Releases](https://github.com/fardjad/software-atelier/releases).

## Quick start

```bash
atelier serve --workspace .atelier --port 4173
```

Open `http://localhost:4173` and create your first initiative, which is one piece of work such as a feature. Then copy the prompt for your coding agent from the page **Agents**. The agent connects with `atelier listen --agent claude-code --initiative <id> --workspace .atelier --once` (print agent instructions with `atelier --skill`). Atelier also has [agents of its own](docs/user/how-to/run-agents.md), which you use with a key for a model service.

Atelier is for local use only and has no login. Read [the known limitations](https://github.com/fardjad/software-atelier/blob/main/SECURITY.md#local-use-only) before you run it on a shared machine or behind a proxy.

## Documentation

Full documentation lives in [`docs/`](docs/README.md):

- [Getting started tutorial](docs/user/tutorials/getting-started.md)
- [CLI and installation reference](docs/user/reference/cli.md)
- [Export a static site](docs/user/how-to/export-static-site.md)
- [Run built-in agents](docs/user/how-to/run-agents.md)
- [Extend Atelier (workspace extensions & npm library)](docs/user/how-to/extend-atelier.md)
- [Workspace and signal architecture](docs/user/explanation/architecture.md)
- [Releasing Atelier (maintainers)](docs/maintainers/how-to/releasing.md)

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
