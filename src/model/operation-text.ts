/** The standard form in which the result of an operation is written as text. */
import type { OperationResult } from "./operations.ts";

/** For a value that has to stay on its line. */
export const oneLine = (text: unknown): string =>
  String(text ?? "")
    .replaceAll(/\s+/g, " ")
    .trim();

/** A value of one artifact, which an agent may have to send back exactly. */
export const exactText = (text: string): string =>
  /[\r\n\u2028\u2029]/.test(text) || text !== text.trim()
    ? JSON.stringify(text)
    : text;

const isSaved = (
  value: unknown,
): value is { readonly id: string; readonly revision: string } => {
  const { id, revision, ...rest } = (value ?? {}) as Record<string, unknown>;
  return (
    typeof id === "string" &&
    typeof revision === "string" &&
    Object.keys(rest).length === 0
  );
};

const valueText = (value: unknown): string =>
  typeof value === "string" ? exactText(value) : JSON.stringify(value);

/** What an operation did. It leaves out `checked`, which repeats what was sent. */
export function operationText({ conflicts, data }: OperationResult): string {
  if (conflicts.length > 0) {
    return [
      "Nothing was changed.",
      ...conflicts.map(
        ({ on, reason, currentRevision }) =>
          `- ${on}: ${reason}${currentRevision ? ` The current revision is ${currentRevision}.` : ""}`,
      ),
    ].join("\n");
  }
  const lines = Object.entries(data ?? {}).map(([name, value]) => {
    if (!Array.isArray(value)) return `${name}: ${valueText(value)}`;
    if (value.length === 0) return `${name}: none`;
    return [
      `${name}:`,
      ...value.map((item) =>
        isSaved(item)
          ? `- ${item.id}  revision ${item.revision}`
          : `- ${valueText(item)}`,
      ),
    ].join("\n");
  });
  return lines.join("\n") || "Done.";
}
