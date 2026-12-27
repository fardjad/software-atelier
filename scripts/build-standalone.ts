import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildClient } from "./build-client.ts";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

export interface StandaloneTarget {
  readonly bunTarget: string;
  readonly os: "darwin" | "linux" | "windows";
  readonly arch: "arm64" | "x64";
  readonly binaryName: string;
  readonly archiveExt: "tar.gz" | "zip";
}

export const STANDALONE_TARGETS: readonly StandaloneTarget[] = [
  {
    bunTarget: "bun-darwin-arm64",
    os: "darwin",
    arch: "arm64",
    binaryName: "atelier",
    archiveExt: "tar.gz",
  },
  {
    bunTarget: "bun-darwin-x64",
    os: "darwin",
    arch: "x64",
    binaryName: "atelier",
    archiveExt: "tar.gz",
  },
  {
    bunTarget: "bun-linux-arm64",
    os: "linux",
    arch: "arm64",
    binaryName: "atelier",
    archiveExt: "tar.gz",
  },
  {
    bunTarget: "bun-linux-x64",
    os: "linux",
    arch: "x64",
    binaryName: "atelier",
    archiveExt: "tar.gz",
  },
  {
    bunTarget: "bun-windows-arm64",
    os: "windows",
    arch: "arm64",
    binaryName: "atelier.exe",
    archiveExt: "zip",
  },
  {
    bunTarget: "bun-windows-x64",
    os: "windows",
    arch: "x64",
    binaryName: "atelier.exe",
    archiveExt: "zip",
  },
];

async function runChecked(
  cmd: readonly string[],
  cwd: string,
  extraEnv?: Record<string, string>,
): Promise<void> {
  const proc = Bun.spawn([...cmd], {
    cwd,
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`Command failed (${code}): ${cmd.join(" ")}`);
  }
}

async function sha256File(filePath: string): Promise<string> {
  const bytes = await Bun.file(filePath).bytes();
  return createHash("sha256").update(bytes).digest("hex");
}

async function archiveFiles(
  stageDir: string,
  files: readonly string[],
  archivePath: string,
  archiveExt: "tar.gz" | "zip",
): Promise<void> {
  if (archiveExt === "tar.gz") {
    await runChecked(["tar", "-czf", archivePath, ...files], stageDir, {
      COPYFILE_DISABLE: "1",
    });
    return;
  }
  await runChecked(["zip", "-q", "-X", archivePath, ...files], stageDir);
}

async function main(): Promise<void> {
  const pkg = (await Bun.file(join(repoRoot, "package.json")).json()) as {
    name: string;
    version: string;
  };
  const outIdx = Bun.argv.indexOf("--out");
  const outArg = outIdx >= 0 ? Bun.argv[outIdx + 1] : undefined;
  const outDir = resolve(outArg ?? join(repoRoot, "dist/releases"));
  const targetIdx = Bun.argv.indexOf("--target");
  const targetFilter =
    targetIdx >= 0 && Bun.argv[targetIdx + 1] ? Bun.argv[targetIdx + 1] : null;
  const skipArchive = Bun.argv.includes("--no-archive");

  const targets = targetFilter
    ? STANDALONE_TARGETS.filter(
        (t) =>
          t.bunTarget === targetFilter || `${t.os}-${t.arch}` === targetFilter,
      )
    : STANDALONE_TARGETS;

  if (targets.length === 0) {
    throw new Error(
      `No matching target for "${targetFilter}". Valid targets: ${STANDALONE_TARGETS.map((t) => `${t.os}-${t.arch}`).join(", ")}`,
    );
  }

  await mkdir(outDir, { recursive: true });

  const clientDir = join(repoRoot, "dist/client");
  await buildClient({ outDir: clientDir, production: true });

  const entryDir = join(repoRoot, ".tmp");
  await mkdir(entryDir, { recursive: true });
  const entryPath = join(entryDir, "standalone-entry.ts");
  await Bun.write(
    entryPath,
    `import clientJs from "../dist/client/client.js" with { type: "text" };
import clientSourceMap from "../dist/client/client.js.map" with { type: "text" };
import stylesCss from "../dist/client/styles.css" with { type: "text" };
import tailwindThemeCss from "../node_modules/tailwindcss/theme.css" with { type: "text" };
import tailwindUtilitiesCss from "../node_modules/tailwindcss/utilities.css" with { type: "text" };
import pkg from "../package.json" with { type: "json" };
import skillMd from "../SKILL.md" with { type: "text" };
import thirdPartyLicensesMd from "../THIRD_PARTY_LICENSES.md" with { type: "text" };
import { runCli } from "../src/cli.ts";
import { setEmbeddedAssets } from "../src/embedded-assets.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";

setEmbeddedAssets({
  name: pkg.name ?? "software-atelier",
  version: pkg.version ?? "0.0.0",
  skillMd,
  thirdPartyLicensesMd,
  clientJs,
  clientSourceMap,
  stylesCss,
  tailwindThemeCss,
  tailwindUtilitiesCss,
});

await runCli(Bun.argv.slice(2), { playbooks: BUILTIN_PLAYBOOK_BUNDLES });
`,
  );

  const checksumLines: string[] = [];

  for (const target of targets) {
    const stageDir = await mkdtemp(join(tmpdir(), "atelier-bin-"));
    try {
      const binOut = join(stageDir, target.binaryName);
      console.log(`Compiling ${target.bunTarget}...`);
      await runChecked(
        [
          process.execPath,
          "build",
          "--compile",
          "--minify",
          "--no-compile-autoload-dotenv",
          "--no-compile-autoload-bunfig",
          `--target=${target.bunTarget}`,
          "--outfile",
          binOut,
          entryPath,
        ],
        repoRoot,
      );

      if (target.os !== "windows") {
        await chmod(binOut, 0o755);
      }

      if (skipArchive) {
        const destBin = join(
          outDir,
          `atelier-${target.os}-${target.arch}${target.os === "windows" ? ".exe" : ""}`,
        );
        await Bun.write(destBin, Bun.file(binOut));
        if (target.os !== "windows") {
          await chmod(destBin, 0o755);
        }
        console.log(`Wrote ${destBin}`);
      } else {
        await Bun.write(
          join(stageDir, "LICENSE"),
          Bun.file(join(repoRoot, "LICENSE")),
        );
        await Bun.write(
          join(stageDir, "THIRD_PARTY_LICENSES.md"),
          Bun.file(join(repoRoot, "THIRD_PARTY_LICENSES.md")),
        );
        const archiveName = `atelier-v${pkg.version}-${target.os}-${target.arch}.${target.archiveExt}`;
        const archivePath = join(outDir, archiveName);
        await archiveFiles(
          stageDir,
          [target.binaryName, "LICENSE", "THIRD_PARTY_LICENSES.md"],
          archivePath,
          target.archiveExt,
        );
        const digest = await sha256File(archivePath);
        checksumLines.push(`${digest}  ${archiveName}`);
        console.log(`Packaged ${archiveName}`);
      }
    } finally {
      await rm(stageDir, { recursive: true, force: true });
    }
  }

  if (!skipArchive && checksumLines.length > 0) {
    const checksumPath = join(outDir, "checksums.txt");
    await Bun.write(checksumPath, `${checksumLines.join("\n")}\n`);
    console.log(`Wrote ${checksumPath}`);
  }
}

await main();
