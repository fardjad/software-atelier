/** Reads a key for a model service in the terminal, without showing it. */
export async function askForKey(address: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error("Run this in a terminal, because it asks for your key.");
  }
  process.stdout.write(`Key for ${address} (not shown): `);
  process.stdin.setRawMode(true);
  let key = "";
  try {
    for await (const chunk of process.stdin) {
      // Some terminals put marks around what you paste.
      const typed = String(chunk)
        .replace("\u001b[200~", "")
        .replace("\u001b[201~", "");
      for (const char of typed) {
        if (char === "\u0003") throw new Error("Stopped");
        const isEnd = char === "\r" || char === "\n";
        // A line break can be left over from pasting the command, or come before the key.
        if (isEnd && key) {
          process.stdout.write(`${key.length} characters received`);
          return key;
        }
        if (char === "\u007f") key = key.slice(0, -1);
        else if (char > " ") key += char;
      }
    }
  } finally {
    process.stdin.setRawMode(false);
    process.stdin.pause();
    process.stdout.write("\n");
  }
  return key;
}
