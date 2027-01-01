import { contributorUrl } from "../../../../../client.ts";
import { PLAYBOOK } from "./contributor.ts";

/** Runs an operation of the Playbook. If it changed nothing, this fails with the reason. */
export async function runOperation(
  name: string,
  input: Readonly<Record<string, unknown>>,
): Promise<void> {
  const res = await fetch(contributorUrl(PLAYBOOK, `operations/${name}`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (res.ok) return;
  const { error, conflicts = [] } = (await res.json().catch(() => ({}))) as {
    readonly error?: string;
    readonly conflicts?: readonly { readonly reason: string }[];
  };
  const reasons = conflicts.map((c) => c.reason).join(" ");
  throw new Error(error || reasons || `This failed (${res.status}).`);
}
