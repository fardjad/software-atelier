# Security policy

## Supported versions

Security fixes are applied to the latest release on the `main` branch.

## Exposure tiers

| Tier   | Scope                                                                                                                       | Boundary                                                                    | Triage threshold                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Tier 1 | Published `software-atelier` npm package (`src/`, `scripts/build-client.ts`, `dist/client/`) and GitHub Pages static bundle | Publicly distributed CLI, web UI assets, and static site                    | Fix moderate, high, and critical runtime issues promptly                        |
| Tier 2 | CI/CD workflows (`.github/workflows/`)                                                                                      | Privileged GitHub Actions with OIDC publishing and Pages deploy permissions | Fix high and critical issues; review moderate issues when patched               |
| Tier 3 | Local development tooling and repo workspace (`.atelier/`, dev dependencies, tests)                                         | Local developer machines only                                               | Fix high and critical issues; low and moderate dev-only alerts are low priority |

## Local use only

`atelier serve` is designed for one person who opens it from the same machine it runs on. It has no login. Authentication is deferred until Atelier supports other setups.

As a stopgap, the server:

- Listens only on `127.0.0.1`, so other devices cannot connect directly
- Rejects requests that are not addressed to `localhost`, `127.0.0.1`, or `[::1]`, which blocks DNS rebinding
- Rejects requests sent by other websites

These checks do not replace authentication. Known limitations:

- Any program or other user account on the same machine can read and change the workspace.
- Workspace extensions run with full access to the server and the page.
- Port forwarding, tunnels, and reverse proxies can make the server available to others, and it cannot tell them apart from you.

A forged comment or signal reaches your coding agent as if you wrote it, so the effect can go beyond the workspace. Do not run the server on a shared machine or make it available through a tunnel or proxy. To share a workspace, [export a static site](docs/user/how-to/export-static-site.md), which is read-only.

## Reporting a vulnerability

Please do not open a public GitHub issue for suspected security vulnerabilities.

Report vulnerabilities privately using [GitHub Security Advisories](https://github.com/fardjad/software-atelier/security/advisories/new). Include a clear description of the issue, reproduction steps, and affected version or commit.
