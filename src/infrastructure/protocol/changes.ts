/**
 * What is different between two states of the same data. The server sends it instead of everything,
 * and the browser keeps each part that did not change as the same object.
 */

/** A part of a list: so many items of the list before, or one item that is new or changed. */
type ListPart =
  | { readonly from: number; readonly count: number }
  | { readonly from: number; readonly change: Change }
  | { readonly to: unknown };

export type Change =
  /** Something else is there now. */
  | { readonly to: unknown }
  | {
      readonly in: Readonly<Record<string, Change>>;
      readonly without?: readonly string[];
    }
  | { readonly list: readonly ListPart[] };

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Null if both are the same. Both have to be data that JSON can say. */
export function changeBetween(before: unknown, after: unknown): Change | null {
  if (Object.is(before, after)) return null;
  if (Array.isArray(before) && Array.isArray(after)) {
    return changeOfList(before, after);
  }
  if (isFields(before) && isFields(after)) return changeOfFields(before, after);
  return { to: after };
}

function changeOfFields(before: Fields, after: Fields): Change | null {
  const changed: Record<string, Change> = {};
  for (const [name, value] of Object.entries(after)) {
    const change = Object.hasOwn(before, name)
      ? changeBetween(before[name], value)
      : { to: value };
    if (change) changed[name] = change;
  }
  const without = Object.keys(before).filter((n) => !Object.hasOwn(after, n));
  if (without.length > 0) return { in: changed, without };
  return Object.keys(changed).length > 0 ? { in: changed } : null;
}

function changeOfList(
  before: readonly unknown[],
  after: readonly unknown[],
): Change | null {
  const earlier = placesBefore(before, after);
  const list: ListPart[] = [];
  after.forEach((item, at) => {
    const from = earlier(at);
    if (from === undefined) {
      list.push({ to: item });
      return;
    }
    const change = changeBetween(before[from], item);
    if (change) {
      list.push({ from, change });
      return;
    }
    const last = list.at(-1);
    if (last && "count" in last && last.from + last.count === from) {
      list[list.length - 1] = { ...last, count: last.count + 1 };
    } else list.push({ from, count: 1 });
  });
  const [only] = list;
  const isSame =
    before.length === after.length &&
    (list.length === 0 ||
      (list.length === 1 &&
        only !== undefined &&
        "count" in only &&
        only.from === 0));
  return isSame ? null : { list };
}

/** Says where each item was before: by its id, or else by what is the same at both ends. */
function placesBefore(
  before: readonly unknown[],
  after: readonly unknown[],
): (at: number) => number | undefined {
  const ids = idsOf(before);
  const idsNow = ids && idsOf(after);
  if (ids && idsNow) {
    const places = new Map(ids.map((id, at) => [id, at]));
    return (at) => places.get(idsNow[at] ?? "");
  }
  const shorter = Math.min(before.length, after.length);
  const moved = before.length - after.length;
  let start = 0;
  while (start < shorter && !changeBetween(before[start], after[start]))
    start++;
  let end = after.length;
  while (
    end > start &&
    end + moved > start &&
    !changeBetween(before[end + moved - 1], after[end - 1])
  )
    end--;
  return (at) => {
    if (at >= end) return at + moved;
    return at < end + moved ? at : undefined;
  };
}

/** Null if the items do not all have an id of their own. */
function idsOf(list: readonly unknown[]): readonly string[] | null {
  const ids: string[] = [];
  for (const item of list) {
    const id = isFields(item) ? (item.id ?? item.slug) : undefined;
    if (typeof id !== "string") return null;
    ids.push(id);
  }
  return new Set(ids).size === ids.length ? ids : null;
}

/** The state after a change. What did not change is the same object as before. */
export function applyChange(before: unknown, change: Change | null): unknown {
  if (!change) return before;
  if ("to" in change) return change.to;
  if ("in" in change) {
    const after: Record<string, unknown> = { ...(before as Fields) };
    for (const name of change.without ?? []) delete after[name];
    for (const [name, part] of Object.entries(change.in)) {
      after[name] = applyChange(after[name], part);
    }
    return after;
  }
  const items = before as readonly unknown[];
  return change.list.flatMap((part) => {
    if ("to" in part) return [part.to];
    return "count" in part
      ? items.slice(part.from, part.from + part.count)
      : [applyChange(items[part.from], part.change)];
  });
}

/** `after`, with every object from `before` that is still the same. */
export const keepSame = <T>(before: T, after: T): T =>
  applyChange(before, changeBetween(before, after)) as T;

/** Names the state that a browser has, so that the server can say what is different now. */
export const HAS_VERSION = "Atelier-Has-Version";
/** Names the state that an answer leads to. */
export const VERSION = "Atelier-Version";
/** Set if the answer is a `Change` of the state that the browser has, or null. */
export const IS_CHANGE = "Atelier-Is-Change";
