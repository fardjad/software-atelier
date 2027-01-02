import { sep } from "node:path";

/** A path with `/`, as the code and the tests write it. Windows has `\`. */
export const withSlashes = (path: string): string => path.split(sep).join("/");
