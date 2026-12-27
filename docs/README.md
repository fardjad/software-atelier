# Documentation

Documentation follows the [Diátaxis](https://diataxis.fr/) structure, split into user and maintainer trees.

## For users

| Type        | Document                                                              | Use when                                                            |
| ----------- | --------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Tutorial    | [Getting started](user/tutorials/getting-started.md)                  | Running your first workspace and human-agent signal loop            |
| How-to      | [Export a static site](user/how-to/export-static-site.md)             | Publishing a read-only workspace snapshot to GitHub Pages           |
| How-to      | [Run built-in agents](user/how-to/run-agents.md)                      | Letting Atelier's own agents work on comments and plans             |
| How-to      | [Extend Atelier](user/how-to/extend-atelier.md)                       | Adding custom blocks, API routes, or building a package on Atelier  |
| Reference   | [CLI and installation reference](user/reference/cli.md)               | Looking up install methods, CLI commands, flags, and config schemas |
| Explanation | [Workspace and signal architecture](user/explanation/architecture.md) | Understanding phases, drift tracking, and the signaling protocol    |

## For maintainers

| Type   | Document                                             | Use when                                            |
| ------ | ---------------------------------------------------- | --------------------------------------------------- |
| How-to | [Releasing Atelier](maintainers/how-to/releasing.md) | Cutting releases to npm, GitHub Releases, and Pages |
