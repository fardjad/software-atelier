/** An extension as somebody writes it, for the compiler and for a browser. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildExtensions } from "../../src/infrastructure/adapters/extensions/browser-bundle.ts";
import { allowExtensions } from "../support/allowed-extensions.ts";
import { showWithExtension, writeExtension } from "../support/extension.ts";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "atelier-external-extension-"));
  await writeExtension(dir);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

test("type-checks outside the repository", async () => {
  const root = join(import.meta.dir, "../..");
  await mkdir(join(dir, "node_modules"));
  await symlink(root, join(dir, "node_modules/software-atelier"), "dir");
  const result = Bun.spawnSync({
    cmd: [
      process.execPath,
      "--no-env-file",
      join(root, "node_modules/typescript/bin/tsc"),
      "--noEmit",
      "--strict",
      "--skipLibCheck",
      "--target",
      "ESNext",
      "--module",
      "Preserve",
      "--jsx",
      "react-jsx",
      "--allowImportingTsExtensions",
      "--types",
      "bun",
      "--typeRoots",
      join(root, "node_modules/@types"),
      "extensions/review-folder/server.ts",
    ],
    cwd: dir,
  });
  expect(
    result.exitCode,
    result.stdout.toString() + result.stderr.toString(),
  ).toBe(0);
  // A whole type check, on any machine.
}, 120_000);

test("its browser code works with the React and the parts of Atelier that are there", async () => {
  const built = await buildExtensions({
    workspaceDir: dir,
    approvals: await allowExtensions(dir),
    clientJs: "",
  });
  expect(built?.css).toContain("tracking-widest");
  const shown = await showWithExtension(built?.js ?? "", dir);
  expect(shown.page).toContain("Reviewer sam");
  expect(shown.page).toContain("Status of page:review");
  expect(shown.views).toContain("All reviewers");
});
