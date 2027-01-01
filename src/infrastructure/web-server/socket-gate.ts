/**
 * Checks who opens a WebSocket. A browser cannot send a header with one, so the key is the first
 * message. Until then, the connection is about nothing and says nothing.
 */
import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import type { Caller } from "../../application/access/index.ts";
import {
  InitiativeNotFoundError,
  type InitiativeRef,
} from "../../application/workspace/index.ts";
import type { Need } from "../../model/index.ts";
import {
  KEY_REFUSED,
  keyMessageSchema,
  NOT_ALLOWED,
  NOT_THERE,
} from "../protocol/hub-codes.ts";
import { type Gate, keyIn, RefusedError } from "./gate.ts";

/** What an address stands for: a connection, or something to read. */
export type Place<Data> = {
  readonly need: Need;
  readonly initiative: InitiativeRef | null;
} & ({ readonly data: Data } | { readonly read: () => Promise<Response> });

/** Whether the one who sent a message has what is needed for it. */
export type May = (need: Need) => boolean;

/** Looks up the key of a connection again. Null if it ended, and then the connection closes. */
export type Who = () => Promise<Caller | null>;

/** Who handles a connection once its key was checked. */
export interface SocketHandler<Data> {
  readonly open: (ws: ServerWebSocket<Data>, who: Who) => void;
  readonly message: (
    ws: ServerWebSocket<Data>,
    message: string | Buffer,
    may: May,
    caller: Caller,
  ) => void;
  readonly close: (
    ws: ServerWebSocket<Data>,
    code: number,
    reason: string,
  ) => void;
}

type Find<Data> = () => Promise<Place<Data> | null>;

/** A connection whose key is not there yet. */
interface Waiting<Data> {
  readonly find: Find<Data>;
}
export type GatedData<Data> = Data | Waiting<Data>;

const CLOSE_CODES = {
  401: KEY_REFUSED,
  403: NOT_ALLOWED,
  // "Try again later", which clients do with every code that is not one of Atelier.
  503: 1013,
} as const;

const KEY_WAIT_MS = 10_000;
const MAX_KEY_MESSAGE = 8192;

const notFound = () => new Response("Not Found", { status: 404 });
const notASocket = () => new Response("Expected a WebSocket", { status: 426 });

interface Visit {
  /** One message after the other, although each one looks up the key again. */
  turn: Promise<void>;
  key?: string;
  place?: Pick<Place<unknown>, "need" | "initiative">;
  timer?: ReturnType<typeof setTimeout>;
}

export function gateSockets<Data extends object>(options: {
  readonly gate: Gate;
  readonly maxPayloadLength: number;
  readonly handler: SocketHandler<Data>;
}) {
  const { gate, handler, maxPayloadLength } = options;
  type Socket = ServerWebSocket<GatedData<Data>>;
  const visits = new Map<Socket, Visit>();
  /** The same object, because the handler remembers its connections. */
  const known = (ws: Socket) => ws as ServerWebSocket<Data>;
  const isWaiting = (data: GatedData<Data>): data is Waiting<Data> =>
    "find" in data;

  const enter = async (ws: Socket, visit: Visit, text: string) => {
    clearTimeout(visit.timer);
    const waiting = ws.data;
    if (!isWaiting(waiting)) return;
    const message =
      text.length <= MAX_KEY_MESSAGE
        ? keyMessageSchema.safeParse(parseJson(text)).data
        : undefined;
    const caller = await gate.enter(message?.key ?? null);
    const place = await waiting.find();
    if (!place || !("data" in place)) {
      ws.close(NOT_THERE, "There is nothing here.");
      return;
    }
    gate.check(caller, place.need, place.initiative);
    // It may have left in the meantime, and then nobody would say so again.
    if (ws.readyState !== WebSocket.OPEN) return;
    if (message) visit.key = message.key;
    visit.place = place;
    ws.data = place.data;
    handler.open(known(ws), async () => {
      try {
        return await gate.enter(message?.key ?? null);
      } catch (error) {
        refuse(ws, error);
        return null;
      }
    });
  };

  const receive = async (ws: Socket, visit: Visit, data: string | Buffer) => {
    if (isWaiting(ws.data)) return enter(ws, visit, String(data));
    // The key can have ended, and its lists can have changed.
    const caller = await gate.enter(visit.key ?? null);
    handler.message(
      known(ws),
      data,
      (need) => gate.allows(caller, need, visit.place?.initiative),
      caller,
    );
  };

  const refuse = (ws: Socket, error: unknown) => {
    if (error instanceof RefusedError) {
      ws.close(CLOSE_CODES[error.status], error.message);
    } else if (error instanceof InitiativeNotFoundError) {
      ws.close(NOT_THERE, "There is nothing here.");
    } else {
      console.error("[atelier] a connection failed:", error);
      ws.close(1011, "The Atelier server had a problem");
    }
  };

  const connect = (
    request: Request,
    server: Server<GatedData<Data>>,
    find: Find<Data>,
  ): Response | undefined =>
    (server as Server<unknown>).upgrade(request, { data: { find } })
      ? undefined
      : notASocket();

  const queue = (ws: Socket, visit: Visit, step: () => unknown) => {
    visit.turn = visit.turn.then(step).then(
      () => {},
      (error) => refuse(ws, error),
    );
  };

  return {
    /** Closes the connections whose key ended, or may not have them any more. */
    async recheck(): Promise<void> {
      for (const [ws, visit] of visits) {
        const { place } = visit;
        if (!place) continue;
        queue(ws, visit, async () => {
          const caller = await gate.enter(visit.key ?? null);
          gate.check(caller, place.need, place.initiative);
        });
      }
      await Promise.all([...visits.values()].map(({ turn }) => turn));
    },
    /** Opens a connection, or answers what is only read. */
    async upgrade(
      request: Request,
      server: Server<GatedData<Data>>,
      find: Find<Data>,
    ): Promise<Response | undefined> {
      const isSocket =
        request.headers.get("upgrade")?.toLowerCase() === "websocket";
      // What is there is only looked up for a key that works.
      if (isSocket) return connect(request, server, find);
      const caller = await gate.enter(keyIn(request));
      const place = await find();
      if (!place) return notFound();
      gate.check(caller, place.need, place.initiative);
      return "read" in place ? place.read() : notASocket();
    },
    websocket: {
      maxPayloadLength,
      open: (ws) => {
        const timer = setTimeout(
          () => ws.close(KEY_REFUSED, "No key arrived."),
          KEY_WAIT_MS,
        );
        visits.set(ws, { turn: Promise.resolve(), timer });
      },
      message: (ws, message) => {
        const visit = visits.get(ws);
        if (visit) queue(ws, visit, () => receive(ws, visit, message));
      },
      close: (ws, code, reason) => {
        const visit = visits.get(ws);
        if (!visit) return;
        clearTimeout(visit.timer);
        visits.delete(ws);
        queue(ws, visit, () => {
          if (!isWaiting(ws.data)) handler.close(known(ws), code, reason);
        });
      },
    } satisfies WebSocketHandler<GatedData<Data>>,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
