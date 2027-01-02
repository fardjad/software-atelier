/** The network of Bun, and the one in memory that all other tests use, do the same. */
import { afterAll, describe, expect, test } from "bun:test";
import { isAway } from "../../src/infrastructure/controller/controller-command.ts";
import { replaceNetwork } from "../support/memory-network.ts";

const real = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket };
const realServe = Bun.serve;
const useReal = () => {
  Object.assign(globalThis, real);
  Object.assign(Bun, { serve: realServe });
};
afterAll(useReal);

/** What a program sees that uses the network in every way that Atelier does. */
async function use() {
  const seen: Record<string, unknown> = {};
  const closed = Promise.withResolvers<unknown>();
  const server = Bun.serve<{ readonly name: string }>({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request, self) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/socket") {
        return self.upgrade(request, { data: { name: "first" } })
          ? undefined
          : new Response("No socket", { status: 426 });
      }
      if (pathname === "/fails") throw new Error("broken");
      if (pathname === "/moved") return Response.redirect("/echo", 302);
      if (pathname === "/waits") await new Promise(() => {});
      return Response.json(
        {
          method: request.method,
          host: request.headers.get("host")?.replace(/\d+$/, "PORT"),
          body: await request.text(),
        },
        { status: 201, headers: { "X-Own": "yes" } },
      );
    },
    error: (error) => new Response(error.message, { status: 503 }),
    websocket: {
      maxPayloadLength: 100,
      message: (ws, message) => {
        if (message === "bye") ws.close(4001, "You said so");
        else ws.send(`${ws.data.name}: ${message}`);
      },
      close: (_ws, code, reason) => closed.resolve([code, reason]),
    },
  });
  const at = (path: string) => `http://127.0.0.1:${server.port}${path}`;
  const codeOf = (sent: Promise<unknown>) =>
    sent.then(
      () => "answered",
      (error) => error.code ?? error.name,
    );

  const answer = await fetch(at("/echo"), { method: "POST", body: "text" });
  seen.answer = [
    answer.status,
    answer.headers.get("x-own"),
    await answer.json(),
  ];
  const named = await fetch(at("/echo"), { headers: { Host: "evil:1" } });
  seen.host = (await named.json()).host;
  const failed = await fetch(at("/fails"));
  seen.failed = [failed.status, await failed.text()];
  const moved = await fetch(at("/moved"));
  seen.moved = [moved.redirected, moved.url === at("/echo")];
  seen.manual = (await fetch(at("/moved"), { redirect: "manual" })).status;
  seen.refusesToMove = await codeOf(fetch(at("/moved"), { redirect: "error" }));
  seen.noSocket = (await fetch(at("/socket"))).status;
  seen.givesUp = await codeOf(
    fetch(at("/waits"), { signal: AbortSignal.timeout(20) }),
  );
  seen.inUse = await codeOf(
    (async () =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: server.port ?? 0,
        fetch: () => new Response(),
      }))(),
  );

  const talk = (path: string, says: readonly string[]) =>
    new Promise((resolve) => {
      const heard: unknown[] = [];
      const socket = new WebSocket(at(path).replace("http", "ws"));
      socket.onopen = () => {
        for (const text of says) socket.send(text);
      };
      socket.onmessage = ({ data }) => heard.push(data);
      socket.onclose = ({ code, reason }) => resolve([heard, code, reason]);
    });
  seen.talk = await talk("/socket", ["one", "two", "bye"]);
  seen.serverSaw = await closed.promise;
  seen.tooLong = await talk("/socket", ["x".repeat(101)]);
  seen.notASocket = await talk("/echo", []);
  seen.turns = await new Promise((resolve) => {
    const turns: string[] = [];
    const socket = new WebSocket(at("/socket").replace("http", "ws"));
    socket.onopen = () => turns.push("replaced");
    socket.addEventListener("open", () => turns.push("added first"));
    socket.onclose = () => resolve(turns);
    socket.onclose = null;
    socket.addEventListener("close", () => turns.push("closed"));
    socket.onclose = () => resolve(turns);
    socket.onopen = () => turns.push("handler");
    socket.addEventListener("open", () => socket.send("bye"));
  });

  const cut = codeOf(fetch(at("/waits")));
  const cutSocket = talk("/socket", []);
  await Bun.sleep(20);
  await server.stop(true);
  seen.cut = await cut;
  seen.cutSocket = ((await cutSocket) as unknown[])[1];
  seen.gone = await codeOf(fetch(at("/echo")));
  return seen;
}

describe("the network", () => {
  test("in memory does what the one of Bun does", async () => {
    useReal();
    const expected = await use();
    replaceNetwork();
    const played = await use();
    for (const { gone, cut } of [expected, played]) {
      expect([gone, cut].filter((code) => !isAway({ code }))).toEqual([]);
    }
    // Not every system has the same name for it. The controller waits for the server with each.
    if (process.platform !== "linux") expected.gone = played.gone;
    expect(played).toEqual(expected);
  });
});
