/**
 * The names of an initiative. Its id is readable and unique in the workspace, but the same id can
 * occur again on another branch, or after a deletion. What belongs to an initiative on this
 * machine therefore has a local name with the id and the time when the initiative was created.
 * Only the time decides which one it is. Local names never leave Atelier.
 */
import type { Initiative } from "./initiative.ts";

type Named = Pick<Initiative, "id" | "createdAt">;

const INITIATIVE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const MAX_ID_LENGTH = 50;

/** For a title without any letter or digit that fits. */
const FALLBACK_ID = "initiative";

/** What is wrong with an id, or null. */
export function initiativeIdProblem(id: string): string | null {
  if (id.length > MAX_ID_LENGTH) {
    return `The id "${id}" is too long. It can have ${MAX_ID_LENGTH} characters.`;
  }
  return INITIATIVE_ID.test(id)
    ? null
    : `"${id}" cannot be an id. Use lowercase letters, digits, and single hyphens between them, such as payment-api.`;
}

/** Makes an id from a title. It is empty if the title has no letter or digit that fits. */
export function readableIdFrom(title: string): string {
  const id = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (id.length <= MAX_ID_LENGTH) return id;
  // The end of the last word that fits completely, or a part of a very long word.
  const end = id.lastIndexOf("-", MAX_ID_LENGTH);
  return id.slice(0, end > 0 ? end : MAX_ID_LENGTH);
}

/** Such as `payment-api` from "Payment API". */
export const initiativeIdFrom = (title: string): string =>
  readableIdFrom(title) || FALLBACK_ID;

/** The time as it is in a local name, or null if it is not a time. */
const compact = (createdAt: unknown): string | null => {
  const at = typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  return Number.isNaN(at)
    ? null
    : new Date(at).toISOString().replace(/[-:.]/g, "");
};

export const hasValidTime = ({ createdAt }: Pick<Named, "createdAt">) =>
  compact(createdAt) !== null;

/** Such as `payment-api-20261219T185606388Z`. */
export function localNameOf({ id, createdAt }: Named): string {
  const time = compact(createdAt);
  if (time === null) throw new Error(`"${id}" has no valid time of creation.`);
  return `${id}-${time}`;
}

const LOCAL_NAME = /^(.+)-(\d{8}T\d{9}Z)$/;

/** What identifies the initiative in a local name, or null if it is not a local name. */
export const timeInLocalName = (name: string): string | null =>
  LOCAL_NAME.exec(name)?.[2] ?? null;

export const idInLocalName = (name: string): string | null =>
  LOCAL_NAME.exec(name)?.[1] ?? null;

/** Finds the local name of the same initiative, which can have another id in front. */
export function findLocalName(
  name: string,
  among: Iterable<string>,
): string | undefined {
  const time = timeInLocalName(name);
  if (time === null) return undefined;
  for (const other of among) {
    if (timeInLocalName(other) === time) return other;
  }
  return undefined;
}
