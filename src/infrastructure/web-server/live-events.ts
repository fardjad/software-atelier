/**
 * Tells open tabs about changes. This is a WebSocket and not an event stream, because browsers
 * allow only six HTTP connections to one server, and the seventh tab would not load.
 */
import type { ServerWebSocket } from "bun";
import type { Caller } from "../../application/access/index.ts";
import type { InitiativeRef } from "../../application/workspace/index.ts";
import type { EventBus, LiveEvent } from "../adapters/events/event-bus.ts";
import type { ClientVersion } from "../protocol/client-version.ts";
import type { Gate } from "./gate.ts";
import { SOCKET_NEEDS } from "./needs.ts";
import type { Presence } from "./presence.ts";
import type { Who } from "./socket-gate.ts";

export interface EventsSocketData {
  readonly kind: "events";
  unsubscribe?: () => void;
}

export const EVENTS_PATH = "/api/events";

export function openEvents(options: {
  readonly ws: ServerWebSocket<EventsSocketData>;
  readonly events: EventBus;
  /** So that a tab notices code that came while it had no connection. */
  readonly clientVersion: ClientVersion | null;
  readonly gate: Gate;
  readonly who: Who;
  readonly presence: Presence;
  readonly findInitiative: (name: string) => Promise<InitiativeRef | null>;
}): void {
  const { ws, events, clientVersion, gate, who, findInitiative, presence } =
    options;
  const send = (event: object) => void ws.send(JSON.stringify(event));

  /** Whether somebody may hear of a change, which can be about an initiative that they cannot see. */
  const mayHear = async (caller: Caller, event: LiveEvent) => {
    if (!gate.allows(caller, SOCKET_NEEDS.events)) return false;
    if (
      event.type === "client-changed" ||
      event.type === "access-changed" ||
      event.type === "people-changed"
    ) {
      return true;
    }
    if (gate.reachesAll(caller)) return true;
    const about =
      event.type === "signal-emitted"
        ? [event.signal.initiativeId ?? ""]
        : (event.initiatives ?? []);
    for (const name of about) {
      const initiative = await findInitiative(name).catch(() => null);
      if (initiative && gate.allows(caller, SOCKET_NEEDS.events, initiative)) {
        return true;
      }
    }
    return false;
  };
  /** One after the other, because a tab compares the versions that they bring. */
  let last = who().then((caller) => {
    send({
      type: "connected",
      clientVersion,
      people: caller ? presence.seenBy(caller) : [],
    });
    // It can have closed in the meantime.
    if (caller && ws.readyState === WebSocket.OPEN) presence.enter(ws, caller);
  });
  ws.data.unsubscribe = events.subscribe((event) => {
    last = last.then(async () => {
      // Its key can have ended, or changed, since the tab opened.
      const caller = await who();
      if (caller && (await mayHear(caller, event))) {
        // It does not say which others changed.
        send(
          event.type === "workspace-updated"
            ? { type: event.type, at: event.at, reason: event.reason }
            : event.type === "people-changed"
              ? { ...event, people: presence.seenBy(caller) }
              : event,
        );
      }
    });
  });
}
