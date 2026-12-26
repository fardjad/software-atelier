# Releasing Atelier

Releases publish to npm (with OIDC provenance), compile standalone binaries, and create a GitHub Release automatically whenever `"version"` in `package.json` is bumped on `main`.

## One-time repository setup

1. **npm Trusted Publishing (OIDC):** On npmjs.com, open `software-atelier` > **Settings** > **Trusted Publisher**, select **GitHub Actions**, and configure:
   - Repository: `fardjad/software-atelier`
   - Workflow filename: `publish.yml`
   - Environment: `npm`
2. **GitHub Environment:** In GitHub **Settings > Environments**, create an environment named `npm`.
3. **GitHub Pages:** In GitHub **Settings > Pages**, set **Source** to **GitHub Actions**. Pushes to `main` automatically deploy `.atelier/` via `.github/workflows/pages.yml`.

## Cutting a release

1. Update `"version"` in `package.json` (for example `0.2.0`).
2. Verify locally:
   ```bash
   bun run check
   bun run typecheck
   bun test
   npm pack --dry-run
   ```
3. Commit and push to `main`.
4. `.github/workflows/publish.yml` runs automatically on pushes touching `package.json`:
   - Checks whether tag `v<package.json version>` already exists. If it does (for example, a dependency or script edit), the workflow skips cleanly.
   - Runs `bun run check`, `bun run typecheck`, and `bun test`.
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
