/** Who has the web app open now, from the connections whose key was checked. */
import type { Caller } from "../../application/access/index.ts";
import { canMeet } from "../../model/index.ts";
import type { EventBus } from "../adapters/events/event-bus.ts";
import type { PersonHere } from "../protocol/access.ts";

export class Presence {
  readonly #tabs = new Map<object, Caller>();
  readonly #events: Pick<EventBus, "publish">;

  constructor(events: Pick<EventBus, "publish">) {
    this.#events = events;
  }

  /**
   * One name for each person, also with several tabs. Whoever can only open some initiatives does
   * not hear of those who can only open others.
   */
  seenBy(caller: Caller): readonly PersonHere[] {
    return namesOf(
      [...this.#tabs.values()].filter((c) => canMeet(caller.asker, c.asker)),
    );
  }

  enter(tab: object, caller: Caller): void {
    this.#change(() => this.#tabs.set(tab, caller));
  }

  leave(tab: object): void {
    this.#change(() => this.#tabs.delete(tab));
  }

  /** Says so only if somebody came or left, and not for each tab. */
  #change(apply: () => void): void {
    const all = () => JSON.stringify(namesOf([...this.#tabs.values()]));
    const before = all();
    apply();
    if (all() !== before) this.#events.publish({ type: "people-changed" });
  }
}

function namesOf(callers: readonly Caller[]): readonly PersonHere[] {
  const people = new Map(
    callers.map(({ actor: { actorId: id, name } }) => [id, { id, name }]),
  );
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}
