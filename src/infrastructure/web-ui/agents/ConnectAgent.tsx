/** A prompt that connects an agent of the user to this initiative. */
import { Copy } from "lucide-react";
import { useState } from "react";
import {
  commandNameOf,
  EXTERNAL_AGENT_ID,
  externalAgentIdFrom,
} from "../../../model/agents/index.ts";
import type { ClientSnapshot } from "../api.ts";
import { connectPrompt } from "./connect-prompt.ts";
import { isOwnAgent } from "./external-agent-names.ts";
import { PlaceChoice } from "./PlaceChoice.tsx";
import { RoleChoice } from "./RoleChoice.tsx";
import { SharedChoice } from "./SharedChoice.tsx";

export function ConnectAgent({
  snapshot,
}: {
  readonly snapshot: ClientSnapshot;
}) {
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [shared, setShared] = useState(false);
  const [copied, setCopied] = useState("");
  const all = snapshot.agents?.catalog.roles ?? [];
  const id = externalAgentIdFrom(name);
  const builtIn = snapshot.agents?.catalog.roles.some((a) => a.id === id);
  const same = snapshot.agents?.external.find(
    (a) => commandNameOf(a.id) === id && isOwnAgent(a),
  );
  const isUsable = EXTERNAL_AGENT_ID.test(id) && !builtIn;
  const note = builtIn
    ? "This is the name of a role. Choose another one."
    : name.trim() && !isUsable
      ? "Use at least one letter from a to z, or a digit."
      : same
        ? `${same.name} is connected already. Two sessions with one name count as one agent.`
        : null;
  const { publicAddress, workspaceDir = ".atelier", system } = snapshot;
  const [isElsewhere, setIsElsewhere] = useState(
    publicAddress === window.location.origin,
  );
  const prompt = connectPrompt({
    name,
    roles: all.filter((r) => chosen.includes(r.id)),
    initiative: {
      id: snapshot.initiative.id,
      title: snapshot.initiative.title,
    },
    ...(publicAddress && isElsewhere
      ? { url: publicAddress, system: "unknown" }
      : {
          url: window.location.origin,
          workspaceDir,
          system: system ?? "unknown",
        }),
    shared,
  });
  return (
    <details
      className="at-surface mt-2 border"
      data-atelier-component="connect-agent"
      open={(snapshot.agents?.external ?? []).length === 0 || undefined}
    >
      <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
        Connect an agent
      </summary>
      <div className="space-y-3 border-t border-[var(--border-subtle)] p-3 text-sm">
        <p className="at-text-support">
          Give this prompt to an agent in the folder of your project. It then
          gets work of this initiative only.
        </p>
        <div>
          <label className="flex items-center gap-2">
            Name
            <input
              className="at-input min-w-0 flex-1 border px-2 py-1 text-sm"
              value={name}
              placeholder="What you want to call the agent"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {note && (
            <p role="status" className="at-text-support mt-1 text-xs">
              {note}
            </p>
          )}
        </div>
        {publicAddress && (
          <PlaceChoice value={isElsewhere} onChange={setIsElsewhere} />
        )}
        <RoleChoice snapshot={snapshot} value={chosen} onChange={setChosen} />
        <SharedChoice value={shared} onChange={setShared} />
        {isUsable && (
          <>
            <pre className="at-subtle max-h-80 overflow-auto border p-2 font-mono text-xs break-words whitespace-pre-wrap">
              {prompt}
            </pre>
            <button
              type="button"
              className="at-btn-primary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold"
              onClick={() =>
                void navigator.clipboard
                  .writeText(prompt)
                  .then(() => setCopied(prompt))
              }
            >
              <Copy className="h-3 w-3" />
              {copied === prompt ? "Copied" : "Copy prompt"}
            </button>
          </>
        )}
      </div>
    </details>
  );
}
