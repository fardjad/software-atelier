import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "../src/application/atelier-service.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { startAtelierServer } from "../src/infrastructure/web-server/server.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";

test("the server only accepts requests made on this machine by its own page", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-local-"));
  const events = new InMemoryEventBus();
  const repo = new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES);
  const service = new AtelierService(repo, events, {
    playbooks: EMBEDDED_PLAYBOOK_BUNDLES,
  });
  await service.createInitiative({ title: "A" });
  const { server, close } = await startAtelierServer({
    service,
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
