import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { startWebAppOfSam } from "./support/web-app.ts";
import { newWorkspace, repositoryOf } from "./support/workspace.ts";

test("the server only accepts requests made on this machine by its own page", async () => {
  const dir = newWorkspace();
  const events = new InMemoryEventBus();
  const repo = repositoryOf(dir);
  const useCases = createTestUseCases(repo, events);
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const { server, close, fetch } = await startWebAppOfSam({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const host = `localhost:${server.port}`;
  const read = async (headers: Record<string, string>) =>
    (await fetch(new URL("/api/initiatives/a", server.url), { headers }))
      .status;
  const send = async (headers: Record<string, string>) =>
    (
      await fetch(new URL("/api/initiatives/a/signals", server.url), {
        method: "POST",
        headers: { Host: host, "Content-Type": "text/plain", ...headers },
        body: JSON.stringify({
          tasks: [{ action: "comment", message: "Hi" }],
        }),
      })
    ).status;

  try {
    expect(await read({ Host: host })).toBe(200);
    expect(await read({ Host: `127.0.0.1:${server.port}` })).toBe(200);
    expect(await read({ Host: `[::1]:${server.port}` })).toBe(200);
    expect(await read({ Host: `evil.example:${server.port}` })).toBe(403);
    expect(await read({ Host: "localhost.evil.example" })).toBe(403);

    expect(await send({ Origin: "http://evil.example" })).toBe(403);
    expect(await send({ Origin: "http://localhost:1" })).toBe(403);
    expect(await send({ Origin: "null" })).toBe(403);
    expect(await repo.listSignals()).toHaveLength(0);
    expect(await send({ Origin: `http://${host}` })).toBe(201);
    expect(await send({})).toBe(201);

    expect(server.hostname).toBe("127.0.0.1");
    const external = Object.values(networkInterfaces())
      .flat()
      .find((address) => address?.family === "IPv4" && !address.internal);
    if (external) {
      const url = `http://${external.address}:${server.port}/api/initiatives/a`;
      await expect(fetch(url)).rejects.toThrow();
    }
  } finally {
    await close();
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);
