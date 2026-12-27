/**
 * Lets two processes call each other over any connection that carries JSON, such as a WebSocket
 * or the channel to a child process.
 */
import { z } from "zod";

const messageSchema = z.union([
  z.object({ call: z.string(), id: z.number(), input: z.unknown() }),
  z.object({ reply: z.number(), ok: z.unknown() }),
  z.object({ reply: z.number(), error: z.string() }),
  z.object({ tell: z.string(), data: z.unknown() }),
]);

/** The connection ended before the answer arrived, so it is unknown whether the call had an effect. */
export class DisconnectedError extends Error {
  constructor() {
    super("The connection was lost.");
  }
}

export interface Peer {
  readonly call: (name: string, input?: unknown) => Promise<unknown>;
  /** Sends something that needs no answer. */
  readonly tell: (name: string, data?: unknown) => void;
  /** Takes a message of the other side, as text or already parsed. */
  readonly receive: (message: unknown) => void;
  /** Ends all calls that still wait for an answer. */
  readonly close: () => void;
}

export function createPeer(options: {
  readonly send: (message: object) => void;
  readonly answer?: (name: string, input: unknown) => Promise<unknown>;
  readonly hear?: (name: string, data: unknown) => void;
}): Peer {
  const { send, answer, hear } = options;
  const waiting = new Map<
    number,
    { readonly ok: (value: unknown) => void; readonly fail: (e: Error) => void }
  >();
  let count = 0;
  let closed = false;

  const reply = async (id: number, name: string, input: unknown) => {
    let message: object;
    try {
      if (!answer) throw new Error(`Nobody answers "${name}".`);
      message = { reply: id, ok: (await answer(name, input)) ?? null };
    } catch (error) {
      message = {
        reply: id,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    if (!closed) send(message);
  };

  return {
    call: (name, input = null) =>
      new Promise((ok, fail) => {
        if (closed) {
          fail(new DisconnectedError());
          return;
        }
        const id = ++count;
        waiting.set(id, { ok, fail });
        send({ call: name, id, input });
      }),
    tell: (name, data = null) => {
      if (!closed) send({ tell: name, data });
    },
    receive: (raw) => {
      let json: unknown = raw;
      if (typeof raw === "string" || raw instanceof Uint8Array) {
        try {
          json = JSON.parse(
            typeof raw === "string" ? raw : new TextDecoder().decode(raw),
          );
        } catch {
          return;
        }
      }
      const parsed = messageSchema.safeParse(json);
      if (!parsed.success) return;
      const message = parsed.data;
      if ("call" in message) {
        void reply(message.id, message.call, message.input);
      } else if ("tell" in message) {
        hear?.(message.tell, message.data);
      } else {
        const own = waiting.get(message.reply);
        waiting.delete(message.reply);
        if ("error" in message) own?.fail(new Error(message.error));
        else own?.ok(message.ok);
      }
    },
    close: () => {
      closed = true;
      const open = [...waiting.values()];
      waiting.clear();
      for (const { fail } of open) fail(new DisconnectedError());
    },
  };
}
