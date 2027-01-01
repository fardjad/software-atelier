import type {
  TestFindingKind,
  TestLayerId,
} from "../../../model/tests/index.ts";

/** The view has several screens. The anchor of its address says which one is open. */
export type Place =
  | { readonly on: "overview" }
  | { readonly on: "layer"; readonly id: string }
  | { readonly on: "piece"; readonly id: string }
  | { readonly on: "file"; readonly id: string }
  | { readonly on: "look"; readonly id: string };

const pathTo = (on: Place["on"], id: string): string =>
  `/views/tests#${on}-${encodeURIComponent(id)}`;

export const OVERVIEW = "/views/tests";
export const layerPath = (id: TestLayerId | "none") => pathTo("layer", id);
export const piecePath = (name: string) => pathTo("piece", name);
export const filePath = (file: string) => pathTo("file", file);
export const lookPath = (kind: TestFindingKind) => pathTo("look", kind);

export function placeOf(hash: string): Place {
  const [, on, id] = /^#?(layer|piece|file|look)-(.+)$/.exec(hash) ?? [];
  if (!on || !id) return { on: "overview" };
  try {
    return { on, id: decodeURIComponent(id) } as Place;
  } catch {
    return { on: "overview" };
  }
}
