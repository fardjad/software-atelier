/**
 * Tells open tabs about changes. This is a WebSocket and not an event stream, because browsers
 * allow only six HTTP connections to one server, and the seventh tab would not load.
 */
import type { ServerWebSocket } from "bun";
import type { EventBus } from "../../application/ports/event-bus.ts";

export interface EventsSocketData {
  readonly kind: "events";
  unsubscribe?: () => void;
}

export const EVENTS_PATH = "/api/events";

export function openEvents(
  ws: ServerWebSocket<EventsSocketData>,
  events: EventBus,
  /** Changes when the browser code changes, so a tab knows that it has to reload. */
  clientVersion: string | null,
): void {
  ws.data.unsubscribe = events.subscribe((event) => {
    ws.send(JSON.stringify(event));
  });
  ws.send(JSON.stringify({ type: "connected", clientVersion }));
}
