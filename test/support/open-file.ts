/**
 * Another program that has a file open, such as an editor or a virus scanner. `read` reads it again
 * and again until its input ends, and prints how often, and how often it was not whole. `hold`
 * keeps every other program from it for some time, which only Windows can do.
 */
import { dlopen } from "bun:ffi";
import { readFile } from "node:fs/promises";

/** The content number `n` of the file. It is long enough for several writes of a system. */
export const contentOf = (n: number): string =>
  JSON.stringify({ n, text: "x".repeat(200_000), again: n });

export function isWhole(text: string): boolean {
  try {
    const { n, again } = JSON.parse(text);
    return text === contentOf(n) && n === again;
  } catch {
    return false;
  }
}

async function readAgain(path: string): Promise<void> {
  let goesOn = true;
  void Bun.stdin.text().then(() => {
    goesOn = false;
  });
  let reads = 0;
  let broken = 0;
  console.log("started");
  while (goesOn) {
    const text = await readFile(path, "utf8").catch(() => null);
    if (text === null) continue;
    reads++;
    if (!isWhole(text)) broken++;
  }
  console.log(JSON.stringify({ reads, broken }));
}

async function hold(path: string, forMs: number): Promise<void> {
  const { symbols } = dlopen("kernel32.dll", {
    CreateFileW: {
      args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "u64"],
      returns: "u64",
    },
  });
  const name = Buffer.from(`${path}\0`, "utf16le");
  // For reading, shared with nobody, and only if it is there.
  const file = symbols.CreateFileW(name, 0x80000000, 0, null, 3, 0, 0n);
  if (file === 0xffff_ffff_ffff_ffffn) throw new Error("It did not open");
  console.log("started");
  await Bun.sleep(forMs);
}

if (import.meta.main) {
  const [action, path = "", forMs] = process.argv.slice(2);
  if (action === "read") await readAgain(path);
  else await hold(path, Number(forMs));
}
