# Security policy

## Supported versions

Security fixes are applied to the latest release on the `main` branch.

## Exposure tiers

| Tier   | Scope                                                                                                                       | Boundary                                                                    | Triage threshold                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Tier 1 | Published `software-atelier` npm package (`src/`, `scripts/build-client.ts`, `dist/client/`) and GitHub Pages static bundle | Publicly distributed CLI, web UI assets, and static site                    | Fix moderate, high, and critical runtime issues promptly                        |
| Tier 2 | CI/CD workflows (`.github/workflows/`)                                                                                      | Privileged GitHub Actions with OIDC publishing and Pages deploy permissions | Fix high and critical issues; review moderate issues when patched               |
| Tier 3 | Local development tooling and repo workspace (`.atelier/`, dev dependencies, tests)                                         | Local developer machines only                                               | Fix high and critical issues; low and moderate dev-only alerts are low priority |

## Reporting a vulnerability

Please do not open a public GitHub issue for suspected security vulnerabilities.

Report vulnerabilities privately using [GitHub Security Advisories](https://github.com/fardjad/software-atelier/security/advisories/new). Include a clear description of the issue, reproduction steps, and affected version or commit.
