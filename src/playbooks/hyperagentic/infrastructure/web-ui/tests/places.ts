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

export const OVERVIEW = "/views/tests";

const addressOf = (anchor: string) =>
  `${OVERVIEW}#${encodeURIComponent(anchor)}`;

export const pathOf = ({ on, id }: FileListPlace): string =>
  addressOf(`${on}-${id}`);

/** Names the list as well, so that the way back is the same after a reload. */
export const filePath = (file: string, { on, id }: FileListPlace): string =>
  addressOf(`${on}-${id}/file-${file}`);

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

/** The end of the address, as the app decodes it. It is also the id of the screen that it opens. */
export function anchorHere(): string {
  try {
    return decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return "";
  }
}

export function placeOf(anchor: string): Place {
  const [, on = "", id = "", file] =
    /^(?:(?!file-)([a-z]+)-(.+?))?(?:(?:^|\/)file-(.+))?$/.exec(anchor) ?? [];
  const from = listOf(on, id);
  if (file) return { on: "file", id: file, from };
  return from ?? { on: "overview" };
}
