/** A command without an account, which other tests only play. */
import { expect, test } from "bun:test";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { serverWithLogin } from "../support/server.ts";

/** Runs a program as a user whom the system does not know, as in some containers. Only Linux can. */
const AS_NOBODY = ["unshare", "--user", "--map-user=12345"];
const canBeNobody =
  process.platform === "linux" &&
  Bun.which("unshare") !== null &&
  Bun.spawnSync([...AS_NOBODY, "true"]).success;

test.if(canBeNobody)(
  "without an account, a key comes from the variables, and `HOME` changes nothing",
  async () => {
    await using web = await serverWithLogin({ onDisk: true });
    const here = ["--workspace", web.dir];
    const program = `
      const { startCli } = await import(${JSON.stringify(join(import.meta.dir, "../../src/cli.ts"))});
      const { EMBEDDED_PLAYBOOK_BUNDLES } = await import(${JSON.stringify(join(import.meta.dir, "../../src/playbooks/index.ts"))});
      await startCli(JSON.parse(process.env.ARGS), { playbooks: EMBEDDED_PLAYBOOK_BUNDLES });`;
    const home = join(web.machine.folder, "home");
    await mkdir(home);
    const runAsNobody = async (args: readonly string[], key: object = {}) => {
      const child = Bun.spawn([...AS_NOBODY, process.execPath, "-e", program], {
        env: {
          PATH: process.env.PATH ?? "",
          HOME: home,
          ARGS: JSON.stringify(args),
          ...key,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const text = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { code: await child.exited, output: text.join("") };
    };
    const list = ["page", "list", ...here];
    const asked = await runAsNobody(["auth", "request", ...here]);
    expect(asked.output).toContain("no home folder");
    const { token, publicKey } = web.keys.cli;
    const without = await runAsNobody(list, { ATELIER_KEY: token });
    expect(without.output).toContain("Set ATELIER_PUBLIC_KEY");
    const { code, output } = await runAsNobody(list, {
      ATELIER_KEY: token,
      ATELIER_PUBLIC_KEY: publicKey,
    });
    expect([code, output]).toEqual([0, expect.any(String)]);
    // Bun itself has a folder there.
    const made = await readdir(home, { recursive: true });
    expect(made.filter((path) => path.includes("atelier"))).toEqual([]);
  },
  30_000,
);
