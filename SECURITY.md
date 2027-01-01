# Security policy

## Supported versions

Only the latest release gets security fixes. They are made on the `main` branch.

## Which problems are fixed first

| Tier   | Scope                                                                                            | Boundary                                                                    | Triage threshold                                                                |
| ------ | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Tier 1 | Published `software-atelier` npm package (`src/`, `dist/client/`) and GitHub Pages static bundle | Publicly distributed CLI, web UI assets, and static site                    | Fix moderate, high, and critical runtime issues promptly                        |
| Tier 2 | CI/CD workflows (`.github/workflows/`)                                                           | Privileged GitHub Actions with OIDC publishing and Pages deploy permissions | Fix high and critical issues; review moderate issues when patched               |
| Tier 3 | Local development tooling and repo workspace (`.atelier/`, dev dependencies, tests)              | Local developer machines only                                               | Fix high and critical issues; low and moderate dev-only alerts are low priority |

## What the login protects

Everybody who uses the web app signs in, and every browser, command line, and program has a [key of its own](docs/user/how-to/manage-keys-and-people.md) that you can limit and end. No option turns this off. The web app listens only on `127.0.0.1` and `[::1]`, unless you [make it available through a proxy](docs/user/how-to/reach-atelier-from-other-machines.md) with `https`. It refuses requests from other websites and to other addresses.

| Who tries to get in                                                                                                                     | What happens                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Another website, device, or user account, or somebody who comes through a tunnel or a proxy                                             | They need a key                                                                                                      |
| An agent in a sandbox that can reach the port                                                                                           | It needs a key                                                                                                       |
| An agent in a sandbox that may run `atelier` [outside of it](docs/user/how-to/run-agents.md#let-atelier-through-a-sandbox)              | It can do what the key of your command line can do                                                                   |
| An agent without a sandbox, or a built-in agent whose shell is not [blocked](docs/user/reference/built-in-agents.md#what-a-role-may-do) | It can do that too, and can get more, because it can read your terminal, your password store, and your browser       |
| A person who may send work                                                                                                              | They can run commands on the machine of the web app, through an agent with a shell                                   |
| A person who may answer, but not send work                                                                                              | They can influence an agent that asked them a question                                                               |
| An admin                                                                                                                                | They can run any code on the machine of the web app, for example with an extension, and so reach everything of yours |

Known limitations:

- The login protects the web app, and not the files. Whoever can write in `.atelier/` can save an accepted decision or a signal there, also one that names you as its sender. [Forbid a sandboxed agent to write there](docs/user/how-to/run-agents.md#keep-an-agent-out-of-the-files-of-the-workspace).
- Programs that run as your user are not kept apart from you. They can read the key of your browser, and replace the program `atelier`.
- Invite only people whom you would let use this machine. Built-in agents run with your rights for everybody, and Atelier does not isolate them.
- Extensions of a workspace run with your rights, in the web app, in the controller if they supply a model key, and in the browser. Commands do not run them. A new or changed extension runs only after an admin [allowed it in the browser](docs/user/how-to/extend-atelier.md#allow-an-extension). The code of an extension that you allowed can allow another one.
- An extension that signs people in decides who gets in and who is an admin. Atelier has no code for any provider and cannot check what the extension says.
- Without a key, the web app says which version it is, in which folders Atelier and the workspace are, and which extension signs people in, also at a public address. A command needs this before it sends its key.
- Everybody who reaches the web app can ask for access without a key, as `atelier auth request` does. Nobody gets any before a person allows it, but somebody who asks very often can push out the requests of others. Limit this in your proxy if the address is public.
- Atelier does not encrypt connections. Between a proxy on another machine and the web app, everything can be read on the network, also keys.

To show a workspace to people without letting them in, [export a static site](docs/user/how-to/export-static-site.md), which is read-only.

## Built-in agents

Agents run with your rights, and Atelier does not isolate them. Their instructions say what they should do, and not what they can do. A model can misunderstand its instructions, or follow text from a page, a file, a website, or an MCP server.

- An agent with a shell can do what you can do in a terminal. It can read `.env` files, change files while another agent has the project files, commit, push, use your logins for other programs, and write to the workspace directly. Atelier refuses the commands of its shell if your command line may do more than its role.
- With the shell off, the file tools still read and change files outside the project. They refuse `.env` files, and only one task at a time changes files with them.
- The file tools keep out of the logins of Atelier, and change no file in the workspace folder except extensions. An agent with a shell can get around both.
- MCP servers and skills of a project run only after an admin trusts the project in the browser. Your own ones always run.
- Atelier asks once for each project whether you trust it, and not again when its files change, such as `.pi/mcp.json` after a `git pull`. An agent that can write them can add a program that the controller starts later.
- Pages, files, and outputs that an agent reads are sent to the model service that you chose.
- What you type to an agent in the browser reaches it through the controller, and the controller says which words they were. So whoever has the key of a controller can add words of their own for a minute after you typed. Give this key only to a controller that you run yourself.
- Limits for costs are checked between requests, so they can be exceeded by one request.
- What agents did is saved on your machine, including the output of commands.

Run agents only on projects that you trust. Every agent has a shell until you turn it off, so turn it off where the work does not need one. Also turn off the MCP tools that it does not need. Use a key with a spending limit.

## Reporting a vulnerability

Please do not open a public GitHub issue for suspected security vulnerabilities.

Report vulnerabilities privately using [GitHub Security Advisories](https://github.com/fardjad/software-atelier/security/advisories/new). Include a clear description of the issue, reproduction steps, and affected version or commit.
