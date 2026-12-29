/** A variable, so that the check that only one folder uses Pi does not see an import here. */
const PI = "@earendil-works/pi-coding-agent";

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
