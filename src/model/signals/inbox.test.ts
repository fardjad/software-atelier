import { expect, test } from "bun:test";
import { type InboxEntry, inboxKindOf } from "./inbox.ts";

test("an entry waits for the user only while a question of it is open", () => {
  const kindOf = (entry: Pick<InboxEntry, "kind" | "awaits">) =>
    inboxKindOf(entry as InboxEntry);
  const awaits = [{ collection: "questions", id: "q" }];
  expect(kindOf({ kind: "waiting", awaits })).toBe("waiting");
  expect(kindOf({ kind: "waiting", awaits: [] })).toBeUndefined();
  // Something else is still to say about this one after the answer.
  expect(kindOf({ kind: "stopped", awaits })).toBe("waiting");
  expect(kindOf({ kind: "stopped", awaits: [] })).toBe("stopped");
});
