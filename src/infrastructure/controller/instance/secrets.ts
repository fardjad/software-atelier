/**
 * Keeps the file tools away from `.env` files. A shell can still read them. Pi runs the hooks of
 * extensions that the user turned on before these, so they see what those made of an input.
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isSecretDotenv } from "../../shared/dotenv.ts";

const REASON =
  "Atelier does not let agents open .env files, because they can hold secrets. Ask the user for the names that you need, or look for a template such as .env.example.";

const FILE_TOOLS = new Set(["read", "edit", "write", "grep", "find", "ls"]);

/** Turns a `file://` URL (including percent-encoded characters) into a filesystem path. */
const normalizePath = (raw: string): string => {
  if (!/^file:/i.test(raw)) return raw;
  try {
    return fileURLToPath(raw);
  } catch {
    try {
      return decodeURIComponent(raw.replace(/^file:\/\//i, ""));
    } catch {
      return raw;
    }
  }
};

/** A link with another name can lead to such a file. */
const leadsToSecret = (rawPath: string, cwd: string): boolean => {
  const path = normalizePath(rawPath);
  if (isSecretDotenv(path)) return true;
  try {
    return isSecretDotenv(realpathSync(resolve(cwd, path)));
  } catch {
    return false;
  }
};

/** The file at the start of a line in the results of a search. */
const FOUND_IN = /^(.+?)[:-]\d+[:-] /;

export function protectSecrets(pi: ExtensionAPI): void {
  pi.on("tool_call", ({ toolName, input }, ctx) => {
    if (!FILE_TOOLS.has(toolName)) return undefined;
    const { path, file_path, glob } = input as Record<string, unknown>;
    const given = [path, file_path, glob].filter((p) => typeof p === "string");
    if (given.some((p) => leadsToSecret(p.replace(/^[@~]/, ""), ctx.cwd))) {
      return { block: true, reason: REASON };
    }
    // The tool runs a moment later. An extension must not change the path until then.
    Object.freeze(input);
    return undefined;
  });
  // A search through a folder also finds them.
  pi.on("tool_result", ({ toolName, input, content }, ctx) => {
    if (toolName !== "grep") return undefined;
    // For a single file, the results only have its name, which was checked above.
    const base = (input as { readonly path?: string }).path ?? ".";
    return {
      content: content.map((part) =>
        part.type === "text"
          ? {
              ...part,
              text: part.text
                .split("\n")
                .filter((line) => {
                  const file = FOUND_IN.exec(line)?.[1];
                  return (
                    !file ||
                    !leadsToSecret(resolve(ctx.cwd, base, file), ctx.cwd)
                  );
                })
                .join("\n"),
            }
          : part,
      ),
    };
  });
}
