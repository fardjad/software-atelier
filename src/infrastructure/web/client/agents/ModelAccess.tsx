import { type ReactNode, useState } from "react";
import {
  type AgentInfo,
  type AgentsState,
  accessOf,
  type ModelAccess,
} from "../../../agents/model.ts";
import { useDraft } from "../drafts.ts";
import { agentsSource } from "./source.ts";

const ADDRESSES = [
  { label: "OpenRouter", address: "https://openrouter.ai/api/v1" },
  { label: "OpenRouter in the EU", address: "https://eu.openrouter.ai/api/v1" },
] as const;

export function ModelAccessSection({ state }: { readonly state: AgentsState }) {
  const own = state.agents.filter((a) => state.ownAccess[a.id]);
  return (
    <section data-atelier-component="agents-model-access-section">
      <h3 className="text-sm font-semibold">Model access</h3>
      <p className="at-text-support mb-2 text-xs">
        Saved in the password store of your system, for this initiative only. A
        new key applies right away, also to instances that are working.
      </p>
      <div className="at-surface border">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-[var(--bg-subtle)] px-4 py-2 text-sm">
          <span className="mr-auto">
            <span className="font-semibold">Shared access</span>
            <span className="at-text-support block text-xs">
              {own.length === 0
                ? "All agents use it"
                : own.length === state.agents.length
                  ? "No agent uses it, because all have their own"
                  : `All agents use it except ${own.map((a) => a.name).join(", ")}`}
            </span>
          </span>
          <AccessStatus access={state.sharedAccess} />
          <button
            type="button"
            aria-label="Check the shared access again"
            className="at-btn-secondary px-2 py-0.5 text-xs"
            onClick={() => agentsSource.act({ type: "check-model-access" })}
          >
            Check again
          </button>
        </div>
        <AccessForm
          saved={state.sharedAccess}
          extensions={state.keyExtensions}
        />
      </div>
      <h4 className="mt-4 text-sm font-semibold">Access for each agent</h4>
      <p className="at-text-support mb-2 text-xs">
        Give an agent its own key if it needs other limits or models.
      </p>
      <ul className="at-surface divide-y divide-[var(--border-subtle)] border">
        {state.agents.map((a) => (
          <AgentAccessRow key={a.id} agent={a} state={state} />
        ))}
      </ul>
    </section>
  );
}

function AgentAccessRow({
  agent,
  state,
}: {
  readonly agent: AgentInfo;
  readonly state: AgentsState;
}) {
  const [open, setOpen] = useState(false);
  const own = state.ownAccess[agent.id];
  const button = "at-btn-secondary px-2 py-0.5 text-xs";
  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm">
        <span className="mr-auto min-w-0">
          <span className="font-semibold">{agent.name}</span>
          <span className="at-text-support block text-xs break-all">
            {own ? `Own access, ${own.address}` : "Shared access"}
          </span>
        </span>
        {own && <AccessStatus access={own} />}
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${own ? "Change" : "Set"} own access: ${agent.name}`}
          className={button}
          onClick={() => setOpen(!open)}
        >
          {open ? "Cancel" : own ? "Change" : "Set own access"}
        </button>
        {own && (
          <button
            type="button"
            aria-label={`Use the shared access: ${agent.name}`}
            className={button}
            onClick={() => {
              setOpen(false);
              agentsSource.act({
                type: "use-shared-access",
                agentId: agent.id,
              });
            }}
          >
            Use the shared access
          </button>
        )}
      </div>
      {open && (
        <div className="border-t border-[var(--border-subtle)]">
          <AccessForm
            agentId={agent.id}
            saved={
              own ?? {
                ...state.sharedAccess,
                source: "key",
                hasKey: false,
                status: "missing",
              }
            }
            extensions={state.keyExtensions}
            onSaved={() => setOpen(false)}
          />
        </div>
      )}
    </li>
  );
}

/** For the settings of one agent, which only refer to the access. */
export function AccessSummary({
  state,
  agentId,
}: {
  readonly state: AgentsState;
  readonly agentId: string;
}) {
  return (
    <span className="text-sm">
      {state.ownAccess[agentId] ? "Own" : "Shared"}{" "}
      <AccessStatus access={accessOf(state, agentId)} />
    </span>
  );
}

function AccessStatus({ access }: { readonly access: ModelAccess }) {
  const { label, color } = ACCESS_STATUS[access.status];
  return (
    <span
      role="status"
      className="text-xs font-semibold"
      style={{ color }}
      title={`Checked at ${new Date(access.checkedAt).toLocaleTimeString()}`}
    >
      {access.problem ?? label}
    </span>
  );
}

const ACCESS_STATUS = {
  works: { label: "Works", color: "var(--positive-text)" },
  rejected: { label: "The key was rejected", color: "var(--danger-text)" },
  missing: { label: "There is no key", color: "var(--warn-text)" },
  unknown: { label: "Not checked", color: "var(--text-muted)" },
} as const;

function AccessForm({
  agentId,
  saved,
  extensions,
  onSaved,
}: {
  /** Missing for the access that agents share. */
  readonly agentId?: string;
  readonly saved: ModelAccess;
  readonly extensions: readonly string[];
  readonly onSaved?: () => void;
}) {
  const draft = `agents:access:${agentId ?? "shared"}`;
  const target = agentId ? { agentId } : {};
  const [address, setAddress] = useDraft(`${draft}:address`, saved.address);
  const [source, setSource] = useDraft(`${draft}:source`, saved.source);
  // Not a draft, because drafts are stored in the browser.
  const [key, setKey] = useState("");
  const known = ADDRESSES.some((a) => a.address === address);
  const [custom, setCustom] = useState(!known);
  /** Saving allows the extension to run, and it can need this again after it changed. */
  const allows = source !== "key";
  const changed =
    address !== saved.address ||
    source !== saved.source ||
    key !== "" ||
    (allows && saved.status !== "works");
  // A saved key stays with the address that it was entered for.
  const hasKey = saved.hasKey && address === saved.address;
  return (
    <form
      className="space-y-4 p-4 text-sm"
      data-atelier-component="agents-model-access"
      onSubmit={(e) => {
        e.preventDefault();
        agentsSource.act({
          type: "save-model-access",
          ...target,
          address,
          source,
          ...(source === "key" && key ? { key } : {}),
        });
        setKey("");
        onSaved?.();
      }}
    >
      <Field label="Service">
        <select
          className="at-input h-9 w-full px-2 text-sm"
          value={custom ? "custom" : address}
          onChange={(e) => {
            const own = e.target.value === "custom";
            setCustom(own);
            if (!own) setAddress(e.target.value);
          }}
        >
          {ADDRESSES.map((a) => (
            <option key={a.address} value={a.address}>
              {a.label}
            </option>
          ))}
          <option value="custom">Another address</option>
        </select>
      </Field>
      <Field
        label="Address"
        help="Every request goes here, and the key is only sent to this address."
      >
        <input
          type="url"
          required
          readOnly={!custom}
          className="at-input h-9 w-full px-2 font-mono text-xs read-only:opacity-60"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      </Field>
      <Field label="Where the key comes from">
        <select
          className="at-input h-9 w-full px-2 text-sm"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="key">I enter it here</option>
          {extensions.map((x) => (
            <option key={x} value={x}>
              Extension: {x}
            </option>
          ))}
        </select>
      </Field>
      {source === "key" ? (
        <Field label="Key">
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            required={!hasKey}
            placeholder={hasKey ? "Saved. Type to replace it" : ""}
            className="at-input h-9 w-full px-2 font-mono text-xs"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </Field>
      ) : (
        <p className="at-text-support text-xs">
          The extension supplies a key when an agent needs one, and a new one if
          it expires or is rejected. If you allow it, its code runs on your
          machine and can use your logins. Atelier asks you again when the code
          changes.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="submit"
          disabled={!changed}
          className="at-btn-primary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
        >
          {allows ? "Allow and save" : "Save"}
        </button>
      </div>
    </form>
  );
}

function Field({
  label,
  help,
  children,
}: {
  readonly label: string;
  readonly help?: string;
  readonly children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: The control is passed as a child.
    <label className="grid items-center gap-x-6 gap-y-1 sm:grid-cols-[1fr_20rem]">
      <span>
        <span className="block font-semibold">{label}</span>
        {help && <span className="at-text-support block text-xs">{help}</span>}
      </span>
      {children}
    </label>
  );
}
