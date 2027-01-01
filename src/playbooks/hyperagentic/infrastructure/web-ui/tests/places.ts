import {
  FINDINGS,
  LAYER_INFO,
  type TestFindingKind,
  type TestLayerId,
} from "../../../model/tests/index.ts";

/** A screen that lists test files. A file is one level below the list that led to it. */
export type FileListPlace =
  | { readonly on: "layer"; readonly id: TestLayerId }
  | { readonly on: "piece"; readonly id: string }
  | { readonly on: "look"; readonly id: TestFindingKind };

/** The view has several screens. The anchor of its address says which one is open. */
export type Place =
  | { readonly on: "overview" }
  | FileListPlace
  | {
      readonly on: "file";
      readonly id: string;
      /** Missing in a link that names only the file. */
      readonly from: FileListPlace | undefined;
    };

const partOf = (on: string, id: string) => `${on}-${encodeURIComponent(id)}`;

export const OVERVIEW = "/views/tests";

export const pathOf = ({ on, id }: FileListPlace): string =>
  `${OVERVIEW}#${partOf(on, id)}`;

/** Names the list as well, so that the way back is the same after a reload. */
export const filePath = (file: string, from: FileListPlace): string =>
  `${pathOf(from)}/${partOf("file", file)}`;

export function nameOf({ on, id }: FileListPlace): string {
  if (on === "layer") return `${LAYER_INFO[id].label} tests`;
  return on === "look" ? FINDINGS[id] : id;
}

function listOf(on: string, id: string): FileListPlace | undefined {
  if (on === "piece") return { on, id };
  if (on === "layer" && Object.hasOwn(LAYER_INFO, id))
    return { on, id: id as TestLayerId };
  if (on === "look" && Object.hasOwn(FINDINGS, id))
    return { on, id: id as TestFindingKind };
  return undefined;
}

export function placeOf(hash: string): Place {
  let from: FileListPlace | undefined;
  for (const part of hash.replace(/^#/, "").split("/")) {
    const [, on = "", coded = ""] = /^([a-z]+)-(.+)$/.exec(part) ?? [];
    let id: string;
    try {
      id = decodeURIComponent(coded);
    } catch {
      break;
    }
    if (on === "file") return { on, id, from };
    from = listOf(on, id);
  }
  return from ?? { on: "overview" };
}
