# Releasing Atelier

Releases publish to npm (with OIDC provenance) and attach standalone compiled binaries to the GitHub Release.

## One-time repository setup

1. **npm Trusted Publishing (OIDC):** On npmjs.com, open `software-atelier` > **Settings** > **Trusted Publisher**, select **GitHub Actions**, and configure:
   - Repository: `fardjad/software-atelier`
   - Workflow filename: `publish.yml`
   - Environment: `npm`
2. **GitHub Environment:** In GitHub **Settings > Environments**, create an environment named `npm`.
3. **GitHub Pages:** In GitHub **Settings > Pages**, set **Source** to **GitHub Actions**. Pushes to `main` automatically deploy `.atelier/` via `.github/workflows/pages.yml`.

## Cutting a release

1. Update `"version"` in `package.json` (for example `0.2.0`) and commit to `main`.
2. Verify locally:
   ```bash
   bun run typecheck
   bun test
   npm pack --dry-run
   ```
3. Create and publish a GitHub Release tagged `v0.2.0` (the tag must match `v<package.json version>`).
4. `.github/workflows/publish.yml` runs automatically:
   - Runs `check`, `typecheck`, and `bun test`.
   - Publishes `software-atelier` to npm with `--provenance --access public` (running `prepack` to bundle `dist/client/`).
   - Compiles standalone binaries for `darwin`, `linux`, and `windows` (`arm64` and `x64`), writes `checksums.txt`, and uploads them to the GitHub Release.

## Building standalone binaries locally

```bash
# Build all 6 targets + checksums.txt
bun run build:binaries

# Build a single target without archiving (fast local smoke test)
bun run build:binaries --target darwin-arm64 --no-archive
```
