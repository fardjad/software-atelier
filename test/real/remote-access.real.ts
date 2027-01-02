/** Atelier behind a proxy with `https`, for browsers and agents on other machines. */
import { expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { devNull } from "node:os";
import { join } from "node:path";
import { canEncrypt, httpsProxy } from "../support/https-proxy.ts";
import { serverWithLogin } from "../support/server.ts";

test.if(canEncrypt)(
  "a browser signs in through a proxy, and an agent there gets its work",
  async () => {
    await using proxy = await httpsProxy();
    await using web = await serverWithLogin({
      publicAddress: proxy.address,
      ...(process.platform === "linux" ? { listenAddress: "127.0.0.2" } : {}),
    });
    proxy.passTo({
      host: process.platform === "linux" ? "127.0.0.2" : "127.0.0.1",
      port: Number(web.url.port),
    });
    const viaProxy = (path: string, body?: object, key?: string) =>
      fetch(`${proxy.address}${path}`, {
        tls: { ca: proxy.ca },
        method: body ? "POST" : "GET",
        headers: {
          Origin: proxy.address,
          "Content-Type": "application/json",
          ...(key ? { Authorization: `Bearer ${key}` } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      } as RequestInit);

    // The browser.
    const page = await viaProxy("/");
    expect(page.headers.get("Strict-Transport-Security")).not.toBeNull();
    const link = await web.web.signInLinks?.make();
    expect(link).toStartWith(`${proxy.address}/#token=`);
    const signedIn = await viaProxy("/api/sign-in", {
      code: link?.split("=")[1],
      name: "Sam",
    });
    expect(signedIn.status).toBe(200);
    const { key } = (await signedIn.json()) as { key: string };
    expect(
      (await viaProxy("/api/initiatives/first", undefined, key)).status,
    ).toBe(200);
    // A link that an admin makes at `localhost` is for other machines too.
    const invited = await web.json(
      web.keys.admin,
      "POST",
      "/api/access/people",
      {
        who: { name: "Ann" },
        rights: { lists: { allow: "everything", block: [] } },
      },
    );
    expect(invited.link).toStartWith(`${proxy.address}/#token=`);
    const socket = new WebSocket(
      `${proxy.address.replace("https", "wss")}/api/events`,
      { tls: { ca: proxy.ca } } as unknown as string[],
    );
    const heard = new Promise((resolve) => {
      socket.onmessage = ({ data }) => resolve(JSON.parse(String(data)).type);
    });
    socket.onopen = () => socket.send(JSON.stringify({ type: "key", key }));
    expect(await heard).toBe("connected");
    socket.close();

    // An agent on another machine, with a key from its variables.
    const send = async (body: string) => {
      const FIRST = "/api/initiatives/first";
      const target = { kind: "phase", id: "discuss" };
      const comment = { phase: "discuss", target, body };
      await viaProxy(`${FIRST}/comments`, comment, key);
      await viaProxy(`${FIRST}/comments/send`, {}, key);
    };
    await send("One");
    const elsewhere = join(web.machine.folder, "elsewhere");
    await mkdir(elsewhere);
    const { cli } = web.keys;
    // In a process of its own, because Bun reads which certificates count when it starts.
    const child = Bun.spawn(
      [
        ...[process.execPath, "--no-env-file", `--config=${devNull}`],
        join(import.meta.dir, "../support/login-program.ts"),
        ...["missing", elsewhere, "listen", "--agent", "owl"],
        ...["--initiative", "first", "--once"],
      ],
      {
        cwd: elsewhere,
        env: {
          PATH: process.env.PATH ?? "",
          HOME: elsewhere,
          NODE_EXTRA_CA_CERTS: proxy.caFile,
          ATELIER_ADDRESS: proxy.address,
          ATELIER_KEY: cli.token,
          ATELIER_PUBLIC_KEY: cli.publicKey,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [out, errors, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect([exitCode, errors]).toEqual([0, ""]);
    expect(JSON.parse(out).tasks[0].message).toContain("One");
  },
  30_000,
);
