# Releasing Atelier

A new `"version"` in `package.json` on `main` starts a release. A workflow then publishes to npm, builds the standalone programs, and creates a GitHub Release.

## One-time repository setup

1. **npm Trusted Publishing (OIDC):** On npmjs.com, open `software-atelier` > **Settings** > **Trusted Publisher**, select **GitHub Actions**, and configure:
   - Repository: `fardjad/software-atelier`
   - Workflow filename: `publish.yml`
   - Environment: `npm`
2. **GitHub Environment:** In GitHub **Settings > Environments**, create an environment named `npm`.
3. **GitHub Pages:** In GitHub **Settings > Pages**, set **Source** to **GitHub Actions**. Pushes to `main` automatically deploy `.atelier/` via `.github/workflows/pages.yml`.

## Cutting a release

1. Update `"version"` in `package.json` (for example `0.3.0`). If the data of Core or of the embedded Playbook changed, check that its data version is higher as well, and that the instructions for the upgrade are complete. They are in `src/application/workspace/check-versions/core-upgrades.ts` and `src/playbooks/hyperagentic/model/playbook/upgrades.ts`. Have somebody who did not write them follow them on a copy of a real workspace, and compare every record with Git afterwards.
2. Verify locally:
   ```bash
   bun run check
   bun run typecheck
   bun run test
   bun run test:real
   bun run check:binary
   npm pack --dry-run
   ```

   If something about the archive changed, also run `bun scripts/try-archive.ts`. It archives and unarchives a chain in a copy of Atelier's own workspace, and has to print 0 differences.

   `check:binary` needs Chrome or Chromium, because it opens the UI in a real browser without a window. It starts one of its own, and never uses one that is open. It builds the program for the system that it runs on. The commands above work the same on Windows. [Test on Windows](test-on-windows.md) says what to install for them, and what to try on its desktop.

   If Pi or what Atelier asks a model service changed, run `bun run check:models` as well. It asks for a key of OpenRouter, does not save it, and costs less than a cent. It saves what the real service answers in `test/real-model-service.json`. Commit that file. If `bun run test` fails afterwards, the real service changed, so change the played one in `test/support/model-service.ts`.
3. Commit and push to `main`.
4. `.github/workflows/publish.yml` runs automatically on pushes touching `package.json`:
   - Checks whether tag `v<package.json version>` already exists. If it does (for example, a dependency or script edit), the workflow skips cleanly.
   - Runs the jobs of `.github/workflows/ci.yml` on Linux, macOS, and Windows, there on x64 and on ARM64: `bun run typecheck`, `bun run test`, `bun run test:real`, and `bun run check:binary`. Linux also runs `bun run check` and `bun run export:pages`. Nothing is published before all four passed.
   - Publishes `software-atelier` to npm with `--provenance --access public` (running `prepack` to bundle `dist/client/`).
   - Compiles standalone binaries for `darwin`, `linux`, and `windows` (`arm64` and `x64`), writes `checksums.txt`, and creates the GitHub Release tagged `v<version>` with auto-generated release notes.

You can also trigger the workflow manually from the Actions tab (`workflow_dispatch`) when `package.json` holds an unreleased version.

## Building standalone binaries locally

```bash
# Build all 6 targets + checksums.txt
bun run build:binaries

# Build a single target without archiving (fast local smoke test)
bun run build:binaries --target darwin-arm64 --no-archive
```
