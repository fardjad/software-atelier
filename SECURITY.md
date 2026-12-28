# Security policy

## Supported versions

Only the latest release gets security fixes. They are made on the `main` branch.

## Which problems are fixed first

| Tier   | Scope                                                                                                                       | Boundary                                                                    | Triage threshold                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Tier 1 | Published `software-atelier` npm package (`src/`, `scripts/build-client.ts`, `dist/client/`) and GitHub Pages static bundle | Publicly distributed CLI, web UI assets, and static site                    | Fix moderate, high, and critical runtime issues promptly                        |
| Tier 2 | CI/CD workflows (`.github/workflows/`)                                                                                      | Privileged GitHub Actions with OIDC publishing and Pages deploy permissions | Fix high and critical issues; review moderate issues when patched               |
| Tier 3 | Local development tooling and repo workspace (`.atelier/`, dev dependencies, tests)                                         | Local developer machines only                                               | Fix high and critical issues; low and moderate dev-only alerts are low priority |

## Local use only

`atelier serve` is designed for one person who opens it from the same machine it runs on. It has no login. A login comes when Atelier supports other setups.

Until then, the server:

- Listens only on `127.0.0.1`, so other devices cannot connect directly
- Rejects requests that are not addressed to `localhost`, `127.0.0.1`, or `[::1]`, which blocks DNS rebinding
- Rejects requests sent by other websites

These checks do not replace authentication. Known limitations:

- Any program or other user account on the same machine can read and change the workspace.
- Extensions of a workspace run with your rights, in the web app, in commands, and in the browser. If you start Atelier in a project from somebody else, its extensions run as well.
- Port forwarding, tunnels, and reverse proxies can make the server available to others, and it cannot tell them apart from you.

A forged comment or signal reaches your coding agent as if you wrote it, so the effect can go beyond the workspace. Do not run the server on a shared machine or make it available through a tunnel or proxy. To share a workspace, [export a static site](docs/user/how-to/export-static-site.md), which is read-only.

## Built-in agents

Agents run with your rights, and Atelier does not isolate them. Their instructions say what they should do, and not what they can do. A model can misunderstand its instructions, or follow text from a page, a file, a website, or an MCP server.

- An agent with a shell can do what you can do in a terminal. It can read `.env` files, change files while another agent has the project files, commit, push, use your logins for other programs, and write to the workspace directly.
- With the shell off, the file tools still read and change files outside the project. They refuse `.env` files, and only one task at a time changes files with them.
- MCP servers and skills of a project run only after you trust the project. Your own ones always run.
- Pages, files, and outputs that an agent reads are sent to the model service that you chose.
- Limits for costs are checked between requests, so they can be exceeded by one request.
- What agents did is saved on your machine, including the output of commands.

Run agents only on projects that you trust. Every agent has a shell until you turn it off, so turn it off where the work does not need one. Also turn off the MCP tools that it does not need. Use a key with a spending limit.

## Reporting a vulnerability

Please do not open a public GitHub issue for suspected security vulnerabilities.

Report vulnerabilities privately using [GitHub Security Advisories](https://github.com/fardjad/software-atelier/security/advisories/new). Include a clear description of the issue, reproduction steps, and affected version or commit.
