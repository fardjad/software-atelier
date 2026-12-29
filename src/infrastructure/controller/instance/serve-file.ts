import fs from "node:fs";

/**
 * Lets a library read a file that is part of the standalone program. Some look for theirs in the
 * folder that they had when the program was built.
 */
export function serveFile(name: string, path: string): void {
  const read = fs.readFileSync;
  fs.readFileSync = ((file: unknown, ...rest: unknown[]) =>
    Reflect.apply(read, fs, [
      String(file).endsWith(name) ? path : file,
      ...rest,
    ])) as typeof read;
}
