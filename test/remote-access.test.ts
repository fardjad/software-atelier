/** Atelier behind a proxy with `https`, for browsers and agents on other machines. */
import { describe, expect, test } from "bun:test";
import { chmod, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  asSentTo,
  listenAddressIn,
  listenOnOwn,
  publicAddressIn,
  rejectForeignRequest,
} from "../src/infrastructure/web-server/own-addresses.ts";
import { connectPrompt } from "../src/infrastructure/web-ui/agents/connect-prompt.ts";
import { canEncrypt, httpsProxy } from "./support/https-proxy.ts";
import { webAppWithLogin } from "./support/web-app.ts";

describe("the public address", () => {
  test("has https, and a name of its own", () => {
    expect(publicAddressIn("https://atelier.example.com/")).toBe(
      "https://atelier.example.com",
    );
    expect(publicAddressIn("https://Atelier.example.com:8443")).toBe(
      "https://atelier.example.com:8443",
    );
    for (const text of ["http://a.example.com", "a.example.com", ""]) {
      expect(() => publicAddressIn(text)).toThrow("has to start with https");
    }
    for (const rest of ["/atelier", "/?a=b", "/#a"]) {
      expect(() => publicAddressIn(`https://a.example.com${rest}`)).toThrow(
        "a name of its own",
      );
    }
    expect(() => publicAddressIn("https://sam@a.example.com")).toThrow(
      "a name of its own",
    );
  });

  test("is needed to listen on another address", () => {
    const at = "https://a.example.com";
    expect(listenAddressIn("0.0.0.0", at)).toBe("0.0.0.0");
    expect(listenAddressIn("[::]", at)).toBe("::");
    expect(() => listenAddressIn("0.0.0.0", undefined)).toThrow(
      "needs --public-address",
    );
    expect(() => listenAddressIn("example.com", at)).toThrow("no IP address");
  });

  test("decides with the names of this machine which requests count", () => {
    const address = "https://a.example.com";
    const isRefused = (host: string, origin?: string) =>
      rejectForeignRequest(
        new Request(`http://${host}/api`, {
          headers: { host, ...(origin ? { origin } : {}) },
        }),
        { address, isLocal: true },
      ) !== null;
    expect(isRefused("a.example.com")).toBe(false);
    expect(isRefused("a.example.com:443")).toBe(false);
    expect(isRefused("localhost:4173")).toBe(false);
    expect(isRefused("a.example.com", address)).toBe(false);
    expect(isRefused("localhost:4173", "http://localhost:4173")).toBe(false);
    // Somebody else, another port, and pages without encryption.
    expect(isRefused("b.example.com")).toBe(true);
    expect(isRefused("a.example.com:8443")).toBe(true);
    expect(isRefused("a.example.com", "http://a.example.com")).toBe(true);
    expect(isRefused("a.example.com", "http://localhost:4173")).toBe(true);
    expect(isRefused("localhost:4173", address)).toBe(true);
  });

  test("is what a route sees, with the rest of the request as it was", async () => {
    const sent = (host: string) =>
      new Request(`http://${host}/api/x?a=b%20c`, {
        method: "POST",
        headers: { host, "x-test": "1" },
        body: "text",
      });
    const seen = asSentTo(sent("a.example.com"), "https://a.example.com");
    expect(seen.url).toBe("https://a.example.com/api/x?a=b%20c");
    expect(seen.method).toBe("POST");
    expect(seen.headers.get("x-test")).toBe("1");
    expect(await seen.text()).toBe("text");
    const local = sent("localhost:4173");
    expect(asSentTo(local, "https://a.example.com")).toBe(local);
  });
});

test("listens for all networks in place of the address of this machine", async () => {
  const places = (also?: string, hasV6 = true) => {
    const got: string[] = [];
    listenOnOwn(
      4173,
      (hostname) => {
        got.push(hostname);
        return { port: 4173, stop: async () => {} };
      },
      { also, hasV6 },
    );
    return got;
  };
  expect(places()).toEqual(["127.0.0.1", "::1"]);
  expect(places("10.0.0.5")).toEqual(["127.0.0.1", "::1", "10.0.0.5"]);
  expect(places("0.0.0.0")).toEqual(["0.0.0.0", "::1"]);
  expect(places("::")).toEqual(["::"]);
  expect(places("127.0.0.1")).toEqual(["127.0.0.1", "::1"]);
  expect(places("0.0.0.0", false)).toEqual(["0.0.0.0"]);
});

test.if(canEncrypt)(
  "a browser signs in through a proxy, and an agent there works with the copied prompt",
  async () => {
    await using proxy = await httpsProxy();
    await using web = await webAppWithLogin({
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

    // The agent, on a machine of its own, in a folder without a workspace.
    const elsewhere = join(web.machine.folder, "elsewhere");
    const project = join(elsewhere, "project");
    const bin = join(elsewhere, "bin");
    await Promise.all([
      mkdir(project, { recursive: true }),
      mkdir(bin, { recursive: true }),
    ]);
    const program = join(import.meta.dir, "support/login-program.ts");
    await writeFile(
      join(bin, "atelier"),
      `#!/bin/sh\nexec "${process.execPath}" "${program}" there "${elsewhere}" "$@"\n`,
    );
    await chmod(join(bin, "atelier"), 0o755);
    const start = (command: string) => {
      const child = Bun.spawn(["sh", "-c", command], {
        cwd: project,
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          HOME: elsewhere,
          NODE_EXTRA_CA_CERTS: proxy.caFile,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      let output = "";
      const done = (async () => {
        const errors = new Response(child.stderr).text();
        const decoder = new TextDecoder();
        for await (const chunk of child.stdout) output += decoder.decode(chunk);
        return { code: await child.exited, output, errors: await errors };
      })();
      return { done, output: () => output };
    };
    const run = async (command: string) => {
      const { code, output, errors } = await start(command).done;
      expect([command, code, errors]).toEqual([command, 0, ""]);
      return output;
    };

    const prompt = connectPrompt({
      name: "Owl",
      roles: [],
      initiative: { id: "first", title: "First" },
      url: proxy.address,
      shared: false,
    });
    expect(prompt).not.toContain(web.dir);
    const [request = "", skill = "", listen = ""] = [
      ...prompt.matchAll(/`(atelier [^`]+)`/g),
    ].map((m) => m[1]);
    expect(request).toStartWith(`atelier auth request-from ${proxy.address}`);

    const asking = start(request);
    let code: string | undefined;
    for (let i = 0; i < 5000 && !code; i++) {
      await Bun.sleep(2);
      code = /^Code: (\S+)$/m.exec(asking.output())?.[1];
    }
    expect(asking.output()).toContain(`${proxy.address}/allow`);
    const allowed = await viaProxy(
      "/api/access-requests/allow",
      { code, name: "Owl", block: [] },
      key,
    );
    expect(allowed.status).toBe(200);
    expect((await asking.done).code).toBe(0);
    expect(await run(skill)).toContain("atelier");

    const send = async (body: string) => {
      const FIRST = "/api/initiatives/first";
      const target = { kind: "phase", id: "discuss" };
      await viaProxy(
        `${FIRST}/comments`,
        { phase: "discuss", target, body },
        key,
      );
      await viaProxy(`${FIRST}/comments/send`, {}, key);
    };
    await send("One");
    const first = JSON.parse(await run(listen));
    expect(first.tasks[0].message).toContain("One");
    const finished = await run(
      `atelier finish ${first.tasks[0].id} --claim ${first.claimId} --as done --summary Done`,
    );
    const again = /^listenAgain: (.*)$/m.exec(finished)?.[1] ?? "";
    expect(again).toBe(first.nextStep.listenAgain);
    await send("Two");
    const second = JSON.parse(await run(again));
    expect(second.tasks[0].message).toContain("Two");

    // Whoever names another address in the variable does not get the key from the other one.
    const withKey = await start(
      `cd / && ATELIER_KEY=${key} ATELIER_ADDRESS=${proxy.address} atelier page list`,
    ).done;
    expect(withKey.code).toBe(1);
    expect(withKey.errors).toContain("Set ATELIER_PUBLIC_KEY");

    // The login is for this folder, and another copy of the project only gets linked to it.
    const copy = join(elsewhere, "copy");
    await mkdir(copy);
    expect(await run(`cd ${copy} && ${request}`)).toContain("signed in to");
    expect(await run(`cd ${copy} && atelier page list`)).toBeString();
    expect((await readdir(project)).filter((f) => f !== ".atelier")).toEqual(
      [],
    );
  },
  120_000,
);
