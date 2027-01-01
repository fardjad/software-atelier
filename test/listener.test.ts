/** `atelier listen` asks the web app of its workspace, and waits while it cannot. */
import { afterEach, expect, test } from "bun:test";
import { dirname } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { captureAtelierCode } from "../src/infrastructure/shared/code-version.ts";
import { webAppAddressFile } from "../src/infrastructure/shared/web-app.ts";
import { testDisk } from "./support/memory-disk.ts";
import { startHere } from "./support/program.ts";
import { openAsSam, signInTo } from "./support/signed-in.ts";
import { aMoment } from "./support/turns.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";
import { newWorkspace, savedFile } from "./support/workspace.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function workspace() {
  const dir = newWorkspace();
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

const listen = (dir: string, id: string, ...more: readonly string[]) => {
  const listener = startHere([
    ...["listen", "--agent", "tester", "--initiative", id, "--once"],
    ...[...more, "--workspace", dir],
  ]);
  cleanups.push(listener.stop);
  return listener;
};

const messageOf = (out: string) => JSON.parse(out).tasks[0].message;

test("waits without a web app, says how to start one, and connects", async () => {
  const { dir, id, send } = await workspace();
  await send("Do this");
  const listener = listen(dir, id);
  await listener.waitFor("err", `Waiting for the web app for ${dir}.`);
  expect(listener.err()).toContain(`atelier serve --workspace ${dir}`);
  expect(listener.err()).toContain("sandbox");
  expect(listener.err()).toContain("Never start a second web app");
  await webAppFor(dir);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.out())).toBe("Do this");
  // It said once that it waits.
  expect(listener.err().split("Waiting for the web app")).toHaveLength(2);
});

test("goes on after the web app restarts", async () => {
  const { dir, id, send } = await workspace();
  await webAppFor(dir);
  const listener = listen(dir, id);
  await aMoment();
  expect([listener.out(), listener.err()]).toEqual(["", ""]);
  await closeWebApps();
  await listener.waitFor("err", "Waiting for the web app");
  await send("After the restart");
  await webAppFor(dir);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.out())).toBe("After the restart");
});

/** Says where the web app of this workspace is, as that does itself. */
async function saveAddress(dir: string, url: string) {
  const file = webAppAddressFile(dir);
  await testDisk.makeFolder(dirname(file));
  await testDisk.write(file, JSON.stringify({ url }));
}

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
  await saveAddress(dir, server.url.origin);
  return { asked: () => asked, stop: () => server.stop(true) };
}

test("waits while the web app is older, and takes nothing from it", async () => {
  const { dir, id, send } = await workspace();
  await send("Do this");
  const older = await fakeWebApp(dir, "0.0.1");
  const listener = listen(dir, id);
  await listener.waitFor("err", "The web app runs older code");
  expect(listener.err()).toContain(`atelier serve --workspace ${dir}`);
  await aMoment();
  expect(older.asked()).toBe(0);
  await older.stop();
  await webAppFor(dir);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.out())).toBe("Do this");
});

test("ends if it is older than the web app, and says to start it again", async () => {
  const { dir, id } = await workspace();
  const newer = await fakeWebApp(dir, "999.0.0");
  const listener = listen(dir, id);
  expect(await listener.ended).toBe(1);
  expect(listener.err()).toContain("Start it again");
  expect(newer.asked()).toBe(0);
  expect(listener.out()).toBe("");
});

test("waits after an extension changed, until the web app restarts", async () => {
  const { dir, id, send } = await workspace();
  const extension = savedFile(dir, "extensions", "tools", "server.js");
  await extension.write("export const nothing = 1;");
  await webAppFor(dir);
  await extension.write("export const nothing = 2;");
  await send("Do this");
  const listener = listen(dir, id);
  await listener.waitFor("err", "The web app runs older code");
  await aMoment();
  expect(listener.out()).toBe("");
  await closeWebApps();
  await webAppFor(dir);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.out())).toBe("Do this");
});

test("gets the task to fix a broken extension", async () => {
  const { dir, id, send } = await workspace();
  await savedFile(dir, "extensions", "broken", "server.js").write(
    "export const a = ;",
  );
  await send("Fix the extension");
  await webAppFor(dir);
  const listener = listen(dir, id);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.out())).toBe("Fix the extension");
  expect(listener.err()).toContain('extension "broken" was not loaded');
});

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
});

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
  await saveAddress(dir, between.url.origin);
  const listener = listen(dir, id);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.out())).toBe("Do this");
  expect(lost).toBe(2);
  expect(new Set(ids).size).toBe(1);
});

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
  expect(listener.err()).toContain("The listener waits.");
  expect(listener.err()).toContain("(/opt/other-atelier)");
  expect(listener.err()).toContain(`(${code.folder})`);
  await aMoment();
  expect(other.asked()).toBe(0);
  await other.stop();
  await webAppFor(dir);
  expect(await listener.ended).toBe(0);
  expect(messageOf(listener.out())).toBe("Do this");
});
