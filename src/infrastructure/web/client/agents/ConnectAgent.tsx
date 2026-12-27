/** A prompt that connects an agent of the user to this initiative. */
import { Copy } from "lucide-react";
import { useState } from "react";
import type { ClientSnapshot } from "../api.ts";
import {
  AGENT_KINDS,
  type AgentKind,
  connectPrompt,
} from "./connect-prompt.ts";

export function ConnectAgent({
  snapshot,
}: {
  readonly snapshot: ClientSnapshot;
}) {
  const [kind, setKind] = useState(AGENT_KINDS[0] as AgentKind);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [copied, setCopied] = useState("");
  const all = snapshot.agents?.catalog.capabilities ?? [];
  const prompt = connectPrompt({
    kind,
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
        <label className="flex items-center gap-2">
          Agent
          <select
            className="at-input border px-2 py-1 text-sm"
            value={kind.id}
            onChange={(e) =>
              setKind(
                AGENT_KINDS.find((k) => k.id === e.target.value) ??
                  (AGENT_KINDS[0] as AgentKind),
              )
            }
          >
            {AGENT_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </label>
        {all.length > 0 && (
          <fieldset>
            <legend className="mb-1">
              What it does with Auto. Choose nothing for everything.
            </legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {all.map((c) => (
                <label
                  key={c.id}
                  title={c.description}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="checkbox"
                    checked={chosen.includes(c.id)}
                    onChange={(e) =>
                      setChosen(
                        e.target.checked
                          ? [...chosen, c.id]
                          : chosen.filter((id) => id !== c.id),
                      )
                    }
                  />
                  {c.id}
                </label>
              ))}
            </div>
          </fieldset>
        )}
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
      </div>
    </details>
  );
}
