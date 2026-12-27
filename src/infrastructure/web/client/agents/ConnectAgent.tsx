/** A prompt that connects an agent of the user to this initiative. */
import { Copy } from "lucide-react";
import { useState } from "react";
import {
  EXTERNAL_AGENT_ID,
  externalAgentIdFrom,
} from "../../../../model/external-agents.ts";
import type { ClientSnapshot } from "../api.ts";
import { CapabilityChoice } from "./CapabilityChoice.tsx";
import { connectPrompt } from "./connect-prompt.ts";

export function ConnectAgent({
  snapshot,
}: {
  readonly snapshot: ClientSnapshot;
}) {
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [copied, setCopied] = useState("");
  const all = snapshot.agents?.catalog.capabilities ?? [];
  const id = externalAgentIdFrom(name);
  const builtIn = snapshot.agents?.catalog.agents.some((a) => a.id === id);
  const same = snapshot.agents?.external.find((a) => a.id === id);
  const isUsable = EXTERNAL_AGENT_ID.test(id) && !builtIn;
  const note = builtIn
    ? "A built-in agent has this name. Choose another one."
    : name.trim() && !isUsable
      ? "Use at least one letter from a to z, or a digit."
      : same
        ? `${same.name} is connected already. Two sessions with one name count as one agent.`
        : null;
  const prompt = connectPrompt({
    name,
    capabilities: all.filter((c) => chosen.includes(c.id)),
    initiative: {
      id: snapshot.activeInitiativeId,
      title: snapshot.config.title,
    },
    workspaceDir: snapshot.workspaceDir ?? ".atelier",
    url: window.location.origin,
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
        <CapabilityChoice
          snapshot={snapshot}
          value={chosen}
          onChange={setChosen}
        />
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
