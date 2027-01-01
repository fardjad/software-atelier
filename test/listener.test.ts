/** `atelier listen` asks the web app of its workspace, and waits while it cannot. */
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { captureAtelierCode } from "../src/infrastructure/shared/code-version.ts";
import { webAppAddressFile } from "../src/infrastructure/shared/web-app.ts";
import { allowExtensions, testProgram } from "./support/allowed-extensions.ts";
import { openAsSam, signInTo } from "./support/signed-in.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function workspace() {
  const base = await realpath(
    await mkdtemp(join(tmpdir(), "atelier-listener-")),
  );
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, ".atelier");
  const useCases = openAsSam(dir, new InMemoryEventBus(), {
    origin: "browser",
  });
  const { id } = await useCases.manageInitiatives.createInitiative({
    title: "Login",
  });
  const send = (message: string) =>
    useCases.sendSignal.send({ tasks: [{ action: "x", message }] });
  return { dir, id, useCases, send };
}

/** Starts the program, and collects what it says. */
function start(dir: string, ...args: readonly string[]) {
  const child = Bun.spawn(
    [
      ...[process.execPath, "--no-env-file", "--config=/dev/null"],
      ...testProgram(...args, "--workspace", dir),
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  cleanups.push(async () => {
    child.kill("SIGKILL");
    await child.exited;
  });
  const said = { out: "", err: "" };
  const read = async (
    key: "out" | "err",
    stream: ReadableStream<Uint8Array>,
  ) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) said[key] += decoder.decode(chunk);
  };
  const ended = Promise.all([
    read("out", child.stdout),
    read("err", child.stderr),
    child.exited,
  ]).then(([, , code]) => code);
  const waitFor = async (key: "out" | "err", text: string) => {
    const until = Date.now() + 10_000;
    while (!said[key].includes(text)) {
      if (Date.now() > until) throw new Error(`Not said: ${said.err}`);
      await Bun.sleep(50);
    }
  };
  return { child, said, ended, waitFor };
}

const listen = (dir: string, id: string, ...more: readonly string[]) =>
  start(
    dir,
    ...["listen", "--agent", "tester", "--initiative", id, "--once"],
    ...more,
  );

const messageOf = (out: string) => JSON.parse(out).tasks[0].message;

test("waits without a web app, says how to start one, and connects", async () => {
  const { dir, id, send } = await workspace();
  await send("Do this");
  const listener = listen(dir, id);
  await listener.waitFor("err", `Waiting for the web app for ${dir}.`);
  expect(listener.said.err).toContain(`atelier serve --workspace ${dir}`);
  expect(listener.said.err).toContain("sandbox");
  expect(listener.said.err).toContain("Never start a second web app");
  expect(listener.child.exitCode).toBe(null);
  await webAppFor(dir);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.said.out)).toBe("Do this");
  // It said once that it waits.
  expect(listener.said.err.split("Waiting for the web app")).toHaveLength(2);
}, 30_000);

test("goes on after the web app restarts", async () => {
  const { dir, id, send } = await workspace();
  await webAppFor(dir);
  const listener = listen(dir, id);
  await Bun.sleep(1500);
  expect(listener.said).toEqual({ out: "", err: "" });
  await closeWebApps();
  await listener.waitFor("err", "Waiting for the web app");
  await send("After the restart");
  await webAppFor(dir);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.said.out)).toBe("After the restart");
}, 30_000);

/** Answers as a web app of this workspace that loaded this version of Atelier. */
async function fakeWebApp(
  dir: string,
  version: string,
  other: { folder?: string; files?: Record<string, string> } = {},
) {
  const code = captureAtelierCode();
  let asked = 0;
  const server = Bun.serve({
    port: 0,
    fetch: (request) => {
      if (new URL(request.url).pathname !== "/api/web-app") {
        asked++;
        return new Response("", { status: 500 });
      }
      return Response.json({
        workspace: dir,
        commandSession: "fake",
        code: {
          folder: code.folder,
          version,
          files: code.files,
          changed: false,
          ...other,
        },
      });
    },
  });
  cleanups.push(() => server.stop(true));
  await mkdir(join(dir, ".local"), { recursive: true });
  await Bun.write(
    webAppAddressFile(dir),
    JSON.stringify({ url: server.url.origin }),
  );
  return { asked: () => asked, stop: () => server.stop(true) };
}

test("waits while the web app is older, and takes nothing from it", async () => {
  const { dir, id, send } = await workspace();
  await send("Do this");
  const older = await fakeWebApp(dir, "0.0.1");
  const listener = listen(dir, id);
  await listener.waitFor("err", "The web app runs older code");
  expect(listener.said.err).toContain(`atelier serve --workspace ${dir}`);
  await Bun.sleep(1000);
  expect(older.asked()).toBe(0);
  expect(listener.child.exitCode).toBe(null);
  await older.stop();
  await webAppFor(dir);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.said.out)).toBe("Do this");
}, 30_000);

test("ends if it is older than the web app, and says to start it again", async () => {
  const { dir, id } = await workspace();
  const newer = await fakeWebApp(dir, "999.0.0");
  const listener = listen(dir, id);
  expect(await listener.ended).toBe(1);
  expect(listener.said.err).toContain("Start it again");
  expect(newer.asked()).toBe(0);
  expect(listener.said.out).toBe("");
}, 30_000);

test("waits after an extension changed, until the web app restarts", async () => {
  const { dir, id, send } = await workspace();
  const extension = join(dir, "extensions", "tools", "server.js");
  await Bun.write(extension, "export const nothing = 1;");
  // In a process of its own, because it has to load the changed extension again.
  const serve = async () => {
    await allowExtensions(dir);
    const web = start(dir, "serve", "--port", "0");
    await web.waitFor("out", "Atelier running");
    return web.child;
  };
  const web = await serve();
  await Bun.write(extension, "export const nothing = 2;");
  await send("Do this");
  const listener = listen(dir, id);
  await listener.waitFor("err", "The web app runs older code");
  await Bun.sleep(1000);
  expect(listener.said.out).toBe("");
  web.kill("SIGKILL");
  await web.exited;
  await serve();
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.said.out)).toBe("Do this");
}, 30_000);

test("gets the task to fix a broken extension", async () => {
  const { dir, id, send } = await workspace();
  await Bun.write(
    join(dir, "extensions", "broken", "server.js"),
    "export const a = ;",
  );
  await allowExtensions(dir);
  await send("Fix the extension");
  const web = start(dir, "serve", "--port", "0");
  await web.waitFor("out", "Atelier running");
  const listener = listen(dir, id);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.said.out)).toBe("Fix the extension");
  expect(listener.said.err).toContain('extension "broken" was not loaded');
}, 30_000);

/** Asks the web app as a listener does. */
async function claimer(dir: string, initiative: string) {
  const web = await webAppFor(dir);
  const { cli } = await signInTo(dir);
  const { commandSession } = (await (
    await web.fetch("/api/web-app")
  ).json()) as { commandSession: string };
  return async (claimRequest: string) =>
    (await (
      await web.fetch("/api/listen", {
        method: "POST",
        headers: { Authorization: `Bearer ${cli.token}` },
        body: JSON.stringify({
          session: commandSession,
          claimRequest,
          agent: "tester",
          initiative,
        }),
      })
    ).json()) as { kind: string; payload?: string };
}

test("the same id gets the same claim, also after a restart", async () => {
  const { dir, id, send, useCases } = await workspace();
  await send("Do this");
  const workOf = (answer: { kind: string; payload?: string }) => {
    expect(answer.kind).toBe("claimed");
    const work = JSON.parse(answer.payload ?? "");
    return { claimId: work.claimId, tasks: work.tasks };
  };
  let ask = await claimer(dir, id);
  const first = workOf(await ask("0123456789abcdef"));
  expect(workOf(await ask("0123456789abcdef"))).toEqual(first);
  await closeWebApps();
  ask = await claimer(dir, id);
  expect(workOf(await ask("0123456789abcdef"))).toEqual(first);
  // Another id is another claim, and there is nothing left to claim.
  expect((await ask("fedcba9876543210")).kind).toBe("nothing");
  const { signals } = await useCases.readSnapshot.getSnapshot();
  expect(signals.flatMap((s) => s.tasks).map((t) => t.claimId)).toEqual([
    first.claimId,
  ]);
  // A finished task is not given again.
  const commands = openAsSam(dir, new InMemoryEventBus(), { origin: "cli" });
  await commands.finishTasks.finish({
    taskIds: [first.tasks[0].id],
    claimId: first.claimId,
    result: "done",
    summary: "Done",
  });
  expect((await ask("0123456789abcdef")).kind).toBe("nothing");
}, 30_000);

test("asks with the same id again if an answer got lost", async () => {
  const { dir, id, send } = await workspace();
  await send("Do this");
  const { server } = await webAppFor(dir);
  const { access } = await signInTo(dir);
  const real = `http://127.0.0.1:${server.port}`;
  const ids: string[] = [];
  let lost = 0;
  // Passes everything on, but drops the first answer that has work.
  const between = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { pathname, search, searchParams } = new URL(request.url);
      const body = request.method === "POST" ? await request.text() : undefined;
      const answer = await fetch(new URL(pathname + search, real), {
        method: request.method,
        headers: request.headers,
        ...(body === undefined ? {} : { body }),
      });
      const text = await answer.text();
      if (pathname === "/api/web-app") {
        // It has the keys of this machine, so it can say who it is at its own address.
        const asked = {
          nonce: searchParams.get("nonce") ?? "",
          address: searchParams.get("address") ?? "",
        };
        const proof = await access.proveWebApp.prove(asked, [asked.address]);
        return Response.json({
          ...JSON.parse(text),
          proof: { address: asked.address, ...proof },
        });
      }
      if (pathname === "/api/listen") {
        ids.push(JSON.parse(body ?? "").claimRequest);
        if (text.includes('"claimed"') && lost++ === 0) {
          return new Response("lost", { status: 502 });
        }
      }
      return new Response(text, { status: answer.status });
    },
  });
  cleanups.push(() => between.stop(true));
  await Bun.write(
    webAppAddressFile(dir),
    JSON.stringify({ url: between.url.origin }),
  );
  const listener = listen(dir, id);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.said.out)).toBe("Do this");
  expect(lost).toBe(2);
  expect(new Set(ids).size).toBe(1);
}, 30_000);

test("waits for a web app of another copy of the same version", async () => {
  const { dir, id, send } = await workspace();
  await send("Do this");
  const code = captureAtelierCode();
  const other = await fakeWebApp(dir, code.version, {
    folder: "/opt/other-atelier",
    files: { "src/only-there.ts": "0" },
  });
  const listener = listen(dir, id);
  await listener.waitFor("err", "different copies of Atelier");
  expect(listener.said.err).toContain("The listener waits.");
  expect(listener.said.err).toContain("(/opt/other-atelier)");
  expect(listener.said.err).toContain(`(${code.folder})`);
  await Bun.sleep(1000);
  expect(listener.child.exitCode).toBe(null);
  expect(other.asked()).toBe(0);
  await other.stop();
  await webAppFor(dir);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.said.out)).toBe("Do this");
}, 30_000);
