/**
 * A network that is only in this process. A request is handed to the server as an object, so there
 * is no socket, and an address where nobody listens is refused instead of asked for outside.
 * `test/real/network.real.ts` checks that it behaves as the one of Bun.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";

type Served = Bun.Serve.Options<unknown> & {
  readonly fetch: (
    this: unknown,
    request: Request,
    server: Bun.Server<unknown>,
  ) => Response | undefined | Promise<Response | undefined>;
  readonly websocket?: Bun.WebSocketHandler<unknown>;
  readonly error?: (error: Error) => Response | Promise<Response>;
  readonly hostname?: string;
  readonly port?: number | string;
};

interface Listening {
  readonly options: Served;
  readonly server: Bun.Server<unknown>;
  readonly isGone: AbortSignal;
  readonly sockets: Set<ServerEnd>;
}

const FIRST_FREE_PORT = 49_152;
/** All addresses of a machine. */
const EVERY = new Set(["0.0.0.0", "::"]);
const SAME = new Map([
  ["localhost", ["127.0.0.1", "::1"]],
  ["[::1]", ["::1"]],
]);

const failed = (code: string, message: string) =>
  Object.assign(new Error(message), { code });
const closedEarly = () =>
  failed("ECONNRESET", "The socket connection was closed unexpectedly.");

/** Without what the code around the sender knows, such as who acts. */
const asAnotherProgram = AsyncLocalStorage.snapshot();

/** What arrives does so later and in order. */
const arrives = (run: () => void) =>
  void setImmediate(() => asAnotherProgram(run));

type Upgrade = (data: unknown) => void;
/** How the server says that a request becomes a connection. */
const upgrades = new WeakMap<Request, Upgrade>();

type Message = string | Buffer<ArrayBuffer>;
const toMessage = (data: unknown): Message =>
  typeof data === "string"
    ? data
    : Buffer.from(data as Uint8Array<ArrayBuffer>);

/** The end of a connection that the server has. */
class ServerEnd {
  readyState: number = WebSocket.OPEN;
  data: unknown;
  readonly #client: MemorySocket;
  readonly #listening: Listening;

  constructor(client: MemorySocket, listening: Listening, data: unknown) {
    this.#client = client;
    this.#listening = listening;
    this.data = data;
    listening.sockets.add(this);
  }
  send(data: unknown): number {
    if (this.readyState !== WebSocket.OPEN) return 0;
    const message = toMessage(data);
    arrives(() => this.#client.receive(message));
    return message.length;
  }
  close(code = 1000, reason = ""): void {
    if (this.readyState !== WebSocket.OPEN) return;
    this.#end(code, reason);
    arrives(() => this.#client.end(code, reason));
  }
  terminate(): void {
    this.close(1006);
  }
  /** What the client sent or did. */
  receive(message: Message): void {
    if (this.readyState !== WebSocket.OPEN) return;
    const { maxPayloadLength = 16 * 1024 * 1024, message: hear } =
      this.#listening.options.websocket ?? {};
    if (Buffer.byteLength(message) > maxPayloadLength)
      this.close(1009, "Received too big message");
    else hear?.(this as unknown as Bun.ServerWebSocket<unknown>, message);
  }
  #end(code: number, reason: string): void {
    this.readyState = WebSocket.CLOSED;
    this.#listening.sockets.delete(this);
    arrives(() =>
      this.#listening.options.websocket?.close?.(
        this as unknown as Bun.ServerWebSocket<unknown>,
        code,
        reason,
      ),
    );
  }
  left(code: number, reason: string): void {
    if (this.readyState === WebSocket.OPEN) this.#end(code, reason);
  }
}

type SocketOptions = { readonly headers?: Bun.HeadersInit } | undefined;

/** `WebSocket` for a server of this process. */
class MemorySocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly url: string;
  readyState = MemorySocket.CONNECTING;
  binaryType = "nodebuffer";
  // Defined below.
  declare onopen: ((event: Event) => void) | null;
  declare onmessage: ((event: MessageEvent) => void) | null;
  declare onclose: ((event: CloseEvent) => void) | null;
  declare onerror: ((event: Event) => void) | null;
  #other: ServerEnd | undefined;

  constructor(url: string | URL, options?: SocketOptions) {
    super();
    this.url = String(url);
    void this.#connect(options).catch(() => this.#fail());
  }

  async #connect(options: SocketOptions): Promise<void> {
    const address = new URL(this.url.replace(/^ws/, "http"));
    const headers = new Headers(options?.headers as HeadersInit | undefined);
    headers.set("Upgrade", "websocket");
    const request = new Request(address, { headers });
    const response = await send(address, request, (listening) => (data) => {
      const end = new ServerEnd(this, listening, data);
      this.#other = end;
      listening.options.websocket?.open?.(
        end as unknown as Bun.ServerWebSocket<unknown>,
      );
      arrives(() => this.#opened());
    });
    if (response) this.#fail();
  }
  #opened(): void {
    if (this.readyState !== MemorySocket.CONNECTING) return;
    this.readyState = MemorySocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }
  #fail(): void {
    if (this.readyState === MemorySocket.CLOSED) return;
    this.dispatchEvent(new Event("error"));
    this.end(1006, "");
  }
  send(data: unknown): void {
    if (this.readyState === MemorySocket.CONNECTING) {
      throw new DOMException("It is not open yet.", "InvalidStateError");
    }
    if (this.readyState !== MemorySocket.OPEN) return;
    const message = toMessage(data);
    arrives(() => this.#other?.receive(message));
  }
  close(code = 1000, reason = ""): void {
    if (this.readyState >= MemorySocket.CLOSING) return;
    this.readyState = MemorySocket.CLOSING;
    arrives(() => {
      this.#other?.left(code, reason);
      this.end(code, reason);
    });
  }
  /** What the server sent or did. */
  receive(data: Message): void {
    this.#opened();
    if (this.readyState !== MemorySocket.OPEN) return;
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
  end(code: number, reason: string): void {
    if (this.readyState === MemorySocket.CLOSED) return;
    this.readyState = MemorySocket.CLOSED;
    const wasClean = code !== 1006;
    this.dispatchEvent(new CloseEvent("close", { code, reason, wasClean }));
  }
}
// Such a handler takes its turn among the listeners, and keeps it when it is replaced.
for (const type of ["open", "message", "close", "error"] as const) {
  const handlers = new WeakMap<MemorySocket, EventListener>();
  function callHandler(this: MemorySocket, event: Event) {
    handlers.get(this)?.call(this, event);
  }
  Object.defineProperty(MemorySocket.prototype, `on${type}`, {
    get(this: MemorySocket) {
      return handlers.get(this) ?? null;
    },
    set(this: MemorySocket, next: EventListener | null) {
      if (next) {
        handlers.set(this, next);
        this.addEventListener(type, callHandler);
      } else {
        handlers.delete(this);
        this.removeEventListener(type, callHandler);
      }
    },
  });
}

const servers = new Map<string, Listening>();
let nextPort = FIRST_FREE_PORT;

const portOf = ({ port, protocol }: URL) =>
  port || (protocol === "https:" ? "443" : "80");

function listenerAt(url: URL): Listening {
  const port = portOf(url);
  const names = SAME.get(url.hostname) ?? [url.hostname];
  for (const name of [...names, ...EVERY]) {
    const found = servers.get(`${name} ${port}`);
    if (found) return found;
  }
  throw Object.assign(
    failed(
      "ECONNREFUSED",
      "Unable to connect. Is the computer able to access the url?",
    ),
    { path: url.href },
  );
}

/** Gives a request to whoever listens there. Undefined if it became a connection. */
async function send(
  url: URL,
  sent: Request,
  upgrade?: (listening: Listening) => Upgrade,
): Promise<Response | undefined> {
  const listening = listenerAt(url);
  const { options, server, isGone } = listening;
  const headers = new Headers(sent.headers);
  // A server only knows its name from this header.
  if (!headers.has("host")) headers.set("host", url.host);
  const request = new Request(
    `${url.protocol}//${headers.get("host")}${url.pathname}${url.search}`,
    {
      method: sent.method,
      headers,
      signal: sent.signal,
      ...(sent.body ? { body: await sent.arrayBuffer() } : {}),
    },
  );
  let connect: (() => void) | undefined;
  if (upgrade) {
    upgrades.set(request, (data) => {
      connect = () => upgrade(listening)(data);
    });
  }
  const answer = async () => {
    // The server gets it later, as from another program.
    await new Promise(setImmediate);
    sent.signal.throwIfAborted();
    try {
      return await options.fetch.call(server, request, server);
    } catch (error) {
      if (options.error) return options.error(error as Error);
      console.error(error);
      return new Response("Internal Server Error", { status: 500 });
    }
  };
  const response = await whileBoth(
    asAnotherProgram(answer),
    sent.signal,
    isGone,
  );
  if (connect) {
    connect();
    return;
  }
  return response ?? new Response(null, { status: 204 });
}

/** Ends early if the client gives up or the server stops. */
async function whileBoth<T>(
  work: Promise<T>,
  client: AbortSignal,
  isGone: AbortSignal,
): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const gaveUp = () => reject(client.reason);
  const gone = () => reject(closedEarly());
  client.addEventListener("abort", gaveUp);
  isGone.addEventListener("abort", gone);
  try {
    return await Promise.race([work, promise]);
  } finally {
    client.removeEventListener("abort", gaveUp);
    isGone.removeEventListener("abort", gone);
  }
}

const MAX_REDIRECTS = 20;

async function memoryFetch(
  input: string | URL | Request,
  init: RequestInit = {},
): Promise<Response> {
  let request = new Request(input as string, init);
  const redirect = init.redirect ?? request.redirect;
  for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
    const url = new URL(request.url);
    if (!["http:", "https:"].includes(url.protocol)) break;
    const answer = (await send(url, request)) as Response;
    const to = answer.headers.get("location");
    const moves = to !== null && answer.status >= 300 && answer.status < 400;
    if (!moves || redirect === "manual") return received(answer, url, hops);
    if (redirect === "error") {
      throw failed("UnexpectedRedirect", "UnexpectedRedirect fetching");
    }
    const next = new URL(to, url);
    const headers = new Headers(request.headers);
    if (next.origin !== url.origin) headers.delete("authorization");
    request = new Request(next, { headers, signal: request.signal });
  }
  throw failed("TooManyRedirects", "The request was redirected too often.");
}

/** As it comes out of a connection: with no object that the server still has. */
function received(answer: Response, url: URL, hops: number): Response {
  const response = new Response(answer.body, {
    status: answer.status,
    statusText: answer.statusText,
    headers: answer.headers,
  });
  Object.defineProperties(response, {
    url: { value: url.href },
    redirected: { value: hops > 0 },
  });
  return response;
}

function memoryServe(options: Served): Bun.Server<unknown> {
  const hostname = options.hostname ?? "0.0.0.0";
  const shown = EVERY.has(hostname) ? "localhost" : hostname;
  const wanted = Number(options.port ?? 0);
  const port = wanted === 0 ? nextPort++ : wanted;
  const places = SAME.get(hostname)?.slice(0, 1) ?? [hostname];
  const keys = places.map((name) => `${name} ${port}`);
  if (keys.some((key) => servers.has(key))) {
    throw Object.assign(
      failed("EADDRINUSE", `Failed to start server. Is port ${port} in use?`),
      { syscall: "listen", errno: 0 },
    );
  }
  const gone = new AbortController();
  const server = {
    port,
    hostname,
    url: new URL(
      `http://${shown.includes(":") ? `[${shown}]` : shown}:${port}/`,
    ),
    development: false,
    timeout: () => {},
    requestIP: () => ({ address: "127.0.0.1", family: "IPv4", port: 1 }),
    upgrade: (request: Request, { data }: { data?: unknown } = {}) => {
      const accept = upgrades.get(request);
      accept?.(data);
      return accept !== undefined;
    },
    stop: async (closeActive = false) => {
      for (const key of keys) servers.delete(key);
      if (!closeActive) return;
      gone.abort();
      for (const socket of listening.sockets) socket.close(1001);
    },
  } as unknown as Bun.Server<unknown>;
  const listening: Listening = {
    options,
    server,
    isGone: gone.signal,
    sockets: new Set(),
  };
  for (const key of keys) servers.set(key, listening);
  return server;
}

interface NodeResponse {
  writeHead: (status: number, headers?: Record<string, string>) => NodeResponse;
  end: (body?: string) => void;
}

/** As much of `createServer` of `node:http` as the sign-in of Pi uses, which answers with pages. */
function memoryCreateServer(
  handle: (request: { readonly url: string }, response: NodeResponse) => void,
) {
  let server: Bun.Server<unknown> | undefined;
  const nothing = () => {};
  return {
    once: nothing,
    off: nothing,
    closeAllConnections: nothing,
    listen(port: number, hostname: string, listens: () => void) {
      server = memoryServe({
        port,
        hostname,
        fetch: ({ url }) => {
          const { promise, resolve } = Promise.withResolvers<Response>();
          let head: ResponseInit = {};
          const response: NodeResponse = {
            writeHead: (status, headers = {}) => {
              head = { status, headers };
              return response;
            },
            end: (body = "") => resolve(new Response(body, head)),
          };
          const { pathname, search } = new URL(url);
          handle({ url: pathname + search }, response);
          return promise;
        },
      });
      arrives(listens);
    },
    address: () => ({ port: server?.port ?? 0 }),
    close(closed: () => void) {
      void server?.stop();
      arrives(closed);
    },
  };
}

/** From now on, nothing in this process reaches a real network. */
export function replaceNetwork(): void {
  Object.assign(globalThis, { fetch: memoryFetch, WebSocket: MemorySocket });
  Object.assign(Bun, { serve: memoryServe });
  // Pi takes it from here when it loads.
  Object.assign(createRequire(import.meta.url)("node:http"), {
    createServer: memoryCreateServer,
  });
}
