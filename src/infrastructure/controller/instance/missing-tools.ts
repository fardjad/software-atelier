/** Says what is missing if a tool of Pi has no program to run, also if it was there at the start. */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  missingToolResult,
  type NeededTool,
} from "../../shared/needed-tools.ts";

/** What Pi says. It names ways to install them, or a download that Atelier never starts. */
const PROBLEMS: readonly (readonly [RegExp, NeededTool])[] = [
  [/^ripgrep \(rg\) is not available and could not be downloaded/, "ripgrep"],
  [/^fd is not available and could not be downloaded/, "fd"],
  [/^No bash shell found\./, "shell"],
];

export const explainMissingTools =
  (system: () => string) =>
  (pi: ExtensionAPI): void => {
    pi.on("tool_result", ({ isError, content }) => {
      const [first] = content;
      if (!isError || first?.type !== "text") return undefined;
      const tool = PROBLEMS.find(([text]) => text.test(first.text))?.[1];
      if (!tool) return undefined;
      const text = missingToolResult(tool, system());
      return { content: [{ type: "text", text }] };
    });
  };
