/** A variable, so that the check that only one folder uses Pi does not see an import here. */
const PI = "@earendil-works/pi-coding-agent";

/** Every kind of file that the folder for extensions of Pi can have. */
export const PI_EXTENSION_FILES = {
  "file.ts": "export default () => {};",
  "script.js": "export default () => {};",
  "folder/index.ts": "export default () => {};",
  "declared/package.json": JSON.stringify({
    pi: { extensions: ["./src/main.ts", "./missing.ts"] },
  }),
  "declared/src/main.ts": "export default () => {};",
  "declared/index.ts": "export default () => {};",
  "notes.md": "Not code",
  "empty/readme.md": "Not an extension",
};

/**
 * An extension of Pi that changes commands, as RTK does. It imports from Pi, as extensions can.
 */
export const rewritingExtension = (
  rewrites: Readonly<Record<string, string>>,
) => `
import { isToolCallEventType } from "${PI}";

export default function (pi) {
  pi.on("tool_call", (event) => {
    if (!isToolCallEventType("bash", event)) return;
    const next = ${JSON.stringify(rewrites)}[event.input.command];
    if (next) event.input.command = next;
  });
}
`;
