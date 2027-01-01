import { type ReactNode, useState } from "react";
import {
  DEFAULT_MAX_CONTEXT_TOKENS,
  DEFAULT_OUTPUT_SETTINGS,
  PI_OUTPUT_LIMITS,
} from "../../../model/agents/index.ts";
import {
  type AgentsState,
  type ModelInfo,
  type PersonalSettings,
  type Retention,
  type Role,
  type RoleSettings,
  settingsOf,
} from "../../protocol/agents.ts";
import { AdminOnly } from "../access/AdminOnly.tsx";
import { type ClientSnapshot, saveRoleSettings } from "../api.ts";
import { useDraft } from "../drafts.ts";
import { BulkButtons } from "./BulkButtons.tsx";
import { LoadProblems } from "./LoadProblems.tsx";
import { McpToolsSetting } from "./McpToolsSetting.tsx";
import { AccessSummary } from "./ModelAccess.tsx";
import { RolePermissions } from "./RolePermissions.tsx";
import { groupRoles } from "./role-groups.ts";

export function RoleSettingsView({
  state,
  snapshot,
  roleId,
  onSelect,
  onOpenConnections,
}: {
  readonly state: AgentsState;
  readonly snapshot: ClientSnapshot;
  readonly roleId: string | undefined;
  readonly onSelect: (roleId: string) => void;
  readonly onOpenConnections: () => void;
}) {
  const agent = state.roles.find((a) => a.id === roleId) ?? state.roles[0];
  const saved = agent && state.settings[agent.id];
  const groups = groupRoles(state.roles, snapshot);
  return (
    <div className="space-y-6" data-atelier-component="agents-settings">
      <div className="grid gap-4 md:grid-cols-[13rem_1fr]">
        <nav aria-label="Role to set up">
          {groups.map(({ from, roles }) => (
            <div key={from} className="mb-4">
              <h3 className="at-text-muted mb-1.5 text-xs font-semibold">
                {from}
              </h3>
              <ul className="at-surface divide-y divide-[var(--border-subtle)] border">
                {roles.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      aria-current={a.id === agent?.id ? "true" : undefined}
                      onClick={() => onSelect(a.id)}
                      className="w-full px-3 py-2 text-left"
                      style={
                        a.id === agent?.id
                          ? { backgroundColor: "var(--accent-subtle)" }
                          : undefined
                      }
                    >
                      <span className="block text-sm font-semibold">
                        {a.name}
                      </span>
                      <span className="at-text-muted block truncate text-xs">
                        {state.settings[a.id]?.active
                          ? settingsOf(state, a.id)?.model || "No model yet"
                          : "Off"}
                      </span>
                    </button>
                  </li>
                ))}{" "}
              </ul>{" "}
            </div>
          ))}{" "}
        </nav>
        {agent && saved && (
          <div key={agent.id} className="min-w-0 space-y-4">
            <RolePermissions state={state} role={agent} />
            <AgentForm
              state={state}
              agent={agent}
              from={groups.find((g) => g.roles.includes(agent))?.from ?? "Core"}
              saved={saved}
              onOpenConnections={onOpenConnections}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** One setting: what it does on the left, and its control on the right. */
function Row({
  label,
  help,
  children,
}: {
  readonly label: string;
  readonly help?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: The control is passed as a child.
    <label className="grid items-center gap-x-6 gap-y-2 py-3 sm:grid-cols-[1fr_13rem]">
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        {help && (
          <span className="at-text-support mt-0.5 block text-xs">{help}</span>
        )}
      </span>
      {children}
    </label>
  );
}

function Group({
  title,
  help,
  children,
}: {
  readonly title: string;
  readonly help: string;
  readonly children: ReactNode;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-bold">{title}</legend>
      <p className="at-text-muted text-xs">{help}</p>
      <div className="at-border-subtle mt-2 divide-y divide-[var(--border-subtle)] border-t">
        {children}
      </div>
    </fieldset>
  );
}

function SkillsSetting({
  skills,
  off,
  onChange,
}: {
  readonly skills: readonly string[];
  readonly off: readonly string[];
  readonly onChange: (off: readonly string[]) => void;
}) {
  // The settings are shared, so they can name skills that only others have.
  const all = [...new Set([...skills, ...off])];
  return (
    <fieldset className="py-3" data-atelier-component="agent-skills">
      <legend className="float-left w-full text-sm font-semibold">
        Skills
      </legend>
      <div className="clear-both flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="at-text-support text-xs">
          The agent does not hear about a skill that is off. New skills are on.
        </p>
        <BulkButtons
          of="skills"
          onAll={() => onChange([])}
          onNone={() => onChange([...all].sort())}
          onInvert={() => onChange(all.filter((s) => !off.includes(s)).sort())}
        />
      </div>
      <ul className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        {all.map((skill) => (
          <li key={skill}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={!off.includes(skill)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? off.filter((s) => s !== skill)
                      : [...off, skill].sort(),
                  )
                }
              />
              {skill}
              {!skills.includes(skill) && (
                <span className="at-text-muted text-xs">
                  Not on this machine
                </span>
              )}
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/** Which extensions of Pi the role loads. It is only for this machine, because they run code. */
function ExtensionsSetting({
  extensions,
  on,
  onChange,
}: {
  readonly extensions: readonly string[];
  readonly on: readonly string[];
  readonly onChange: (on: readonly string[]) => void;
}) {
  const all = [...new Set([...extensions, ...on])].sort();
  return (
    <fieldset className="py-3" data-atelier-component="agent-pi-extensions">
      <legend className="float-left w-full text-sm font-semibold">
        Extensions of Pi
      </legend>
      <p className="at-text-support clear-both text-xs">
        An extension can run any code with your rights, and Atelier cannot check
        what its own tools do. All are off, also new ones. A change restarts the
        agent, which empties its context. An agent that works does it after its
        task.
      </p>
      {all.length === 0 ? (
        <p className="at-text-muted mt-2 text-xs">
          None found in the folder <code>extensions</code> of your setup of Pi.
          Those of the project are never listed.
        </p>
      ) : (
        <ul className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
          {all.map((name) => (
            <li key={name}>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={on.includes(name)}
                  onChange={(e) =>
                    onChange(
                      e.target.checked
                        ? [...on, name].sort()
                        : on.filter((n) => n !== name),
                    )
                  }
                />
                <span className="break-all">{name}</span>
                {!extensions.includes(name) && (
                  <span className="at-text-muted text-xs">
                    Not on this machine
                  </span>
                )}
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

type Thinking = RoleSettings["thinking"];
const THINKING: Record<Thinking, string> = {
  off: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
};

const ThinkingOptions = () =>
  Object.entries(THINKING).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));

const ModelOptions = ({ state }: { readonly state: AgentsState }) =>
  state.models.map((m) => (
    <option key={m.id} value={m.id}>
      {m.brief ? `${m.id} (${m.brief})` : m.id}
    </option>
  ));

const RETENTION: Record<Retention, string> = {
  none: "Available without keeping prompts.",
  flagged: "Available without keeping prompts, except those that look unsafe.",
  kept: "The service may keep prompts.",
};

/** What helps to choose a model. */
function ModelFacts({ info }: { readonly info: ModelInfo }) {
  const { intelligence, coding } = info.scores ?? {};
  return (
    <>
      Price: {info.price}
      {info.largePrice && `, and ${info.largePrice}`}.
      {(intelligence !== undefined || coding !== undefined) && (
        <>
          {" "}
          Scores by Artificial Analysis, up to 100:{" "}
          {[
            ...(intelligence === undefined
              ? []
              : [`${intelligence} for intelligence`]),
            ...(coding === undefined ? [] : [`${coding} as a coding agent`]),
          ].join(" and ")}
          .
        </>
      )}
      {info.retention && ` ${RETENTION[info.retention]}`}
    </>
  );
}

/** A chosen model has to show up even if the access does not offer it, or not yet. */
const SavedModelOption = ({
  state,
  model,
}: {
  readonly state: AgentsState;
  readonly model: string | undefined;
}) =>
  model && !state.models.some((m) => m.id === model) ? (
    <option value={model}>
      {model}
      {state.models.length > 0 ? " (not offered)" : ""}
    </option>
  ) : null;

type OutputSetting = keyof typeof DEFAULT_OUTPUT_SETTINGS;

const OUTPUT_ROWS: readonly {
  readonly name: OutputSetting;
  readonly label: string;
  readonly help: string;
  readonly min: number;
  readonly max: number;
}[] = [
  {
    name: "outputLines",
    label: "Line limit for outputs",
    help: "An output of a command, script, file, or search with more lines is shortened. 0 turns this limit off.",
    min: 0,
    max: PI_OUTPUT_LIMITS.lines,
  },
  {
    name: "outputKb",
    label: "KB limit for outputs",
    help: "An output that is larger is shortened as well. 0 turns this limit off.",
    min: 0,
    max: PI_OUTPUT_LIMITS.kb,
  },
  {
    name: "outputShownLines",
    label: "First and last lines",
    help: "How many of each the agent sees of a shortened output. Long lines make it fewer, because each end has at most a quarter of the KB limit.",
    min: 1,
    max: 1000,
  },
];

/** When the agent gets a large output shortened. An empty field means the default. */
function OutputSettings({
  agent,
  form,
  onChange,
}: {
  readonly agent: Role;
  readonly form: RoleSettings;
  readonly onChange: (next: Partial<RoleSettings>) => void;
}) {
  const pi = `${PI_OUTPUT_LIMITS.lines.toLocaleString("en-US")} lines or ${PI_OUTPUT_LIMITS.kb} KB`;
  if (agent.answersAgents) {
    return (
      <div className="py-3" data-atelier-component="agent-outputs">
        <span className="block text-sm font-semibold">Large outputs</span>
        <span className="at-text-support mt-0.5 block text-xs">
          The {agent.name.toLowerCase()} gets outputs as Pi gives them, up to{" "}
          {pi}, because it is sent to read them.
        </span>
      </div>
    );
  }
  return (
    <fieldset className="py-3" data-atelier-component="agent-outputs">
      <legend className="float-left w-full text-sm font-semibold">
        Large outputs
      </legend>
      <p className="at-text-support clear-both text-xs">
        A large output is shortened, and the agent can read the rest if it needs
        it. Pi cuts at {pi} even without a limit here. An empty field means the
        default.
      </p>
      {OUTPUT_ROWS.map(({ name, label, help, min, max }) => (
        <Row key={name} label={label} help={help}>
          <input
            type="number"
            min={min}
            max={max}
            className={CONTROL}
            placeholder={`Default: ${DEFAULT_OUTPUT_SETTINGS[name]}`}
            value={form[name] ?? ""}
            onChange={(e) =>
              onChange({
                [name]: e.target.value === "" ? null : Number(e.target.value),
              })
            }
          />
        </Row>
      ))}
    </fieldset>
  );
}

const CONTROL = "at-input h-9 w-full px-2 text-sm";
const CHECKBOX = "h-4 w-4 sm:justify-self-end";

function AgentForm({
  state,
  agent,
  from,
  saved,
  onOpenConnections,
}: {
  readonly state: AgentsState;
  readonly agent: Role;
  /** The Playbook or extension that defines the role, or Core. */
  readonly from: string;
  readonly saved: RoleSettings;
  readonly onOpenConnections: () => void;
}) {
  const [draft, setDraft] = useDraft<Partial<RoleSettings>>(
    `agents:settings:${agent.id}`,
    {},
  );
  const [justSaved, setJustSaved] = useState(false);
  const [problem, setProblem] = useState("");
  const form = { ...saved, ...draft };
  const savedOwn = state.personal[agent.id] ?? {};
  const [ownDraft, setOwnDraft] = useDraft<PersonalSettings | null>(
    `agents:personal:${agent.id}`,
    null,
  );
  const own = ownDraft ?? savedOwn;
  const model = own.model ?? form.model;
  const info = state.models.find((m) => m.id === model);
  const changed =
    JSON.stringify(form) !== JSON.stringify(saved) ||
    own.model !== savedOwn.model ||
    own.thinking !== savedOwn.thinking ||
    JSON.stringify(own.extensionsOn ?? []) !==
      JSON.stringify(savedOwn.extensionsOn ?? []);
  const change = (next: Partial<RoleSettings>) => {
    setJustSaved(false);
    setDraft((d) => ({ ...d, ...next }));
  };
  const changeOwn = (
    next: { [K in keyof PersonalSettings]: PersonalSettings[K] | undefined },
  ) => {
    setJustSaved(false);
    // Without a value, JSON leaves the setting out, and the shared one applies.
    setOwnDraft(JSON.parse(JSON.stringify({ ...own, ...next })));
  };
  const clear = () => {
    setDraft({});
    setOwnDraft(null);
  };
  return (
    <form
      className="at-surface space-y-6 border p-4"
      data-atelier-component="agent-settings-form"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem("");
        saveRoleSettings(
          agent.id,
          { shared: saved, personal: savedOwn },
          { shared: form, personal: own },
        ).then(
          () => {
            clear();
            setJustSaved(true);
          },
          (err: Error) => setProblem(`Not saved: ${err.message}`),
        );
      }}
    >
      <div>
        <h3 className="text-base font-bold">{agent.name}</h3>
        <p className="at-text-support text-sm">{agent.work}</p>
      </div>
      {!state.connected && (
        <p className="at-text-support text-xs">
          Start the controller to see the models that you can choose, and new
          skills, MCP servers, and extensions.
        </p>
      )}
      {state.problems[agent.id] && !changed && (
        <p className="text-xs" style={{ color: "var(--danger-text)" }}>
          {state.problems[agent.id]}.
        </p>
      )}
      <LoadProblems state={state} />
      <Group title="Only for you" help="Saved on this machine.">
        <div className="flex flex-wrap items-center gap-3 py-3">
          <span className="mr-auto">
            <span className="block text-sm font-semibold">Model access</span>
            <span className="at-text-support block text-xs">
              The address and key for the models
            </span>
          </span>
          <AccessSummary state={state} roleId={agent.id} />
          <button
            type="button"
            className="at-btn-secondary px-2 py-0.5 text-xs"
            onClick={onOpenConnections}
          >
            Open Connections
          </button>
        </div>
        <AdminOnly className="divide-y divide-[var(--border-subtle)]">
          <Row
            label="Your model"
            help={
              !model ? (
                "The agent cannot start without a model, so its tasks wait"
              ) : info ? (
                <ModelFacts info={info} />
              ) : state.models.length > 0 ? (
                "Its price is unknown"
              ) : (
                "The controller finds its price"
              )
            }
          >
            <select
              className={CONTROL}
              value={own.model ?? ""}
              onChange={(e) =>
                changeOwn({ model: e.target.value || undefined })
              }
            >
              <option value="">Shared: {form.model || "no model yet"}</option>
              <SavedModelOption state={state} model={own.model} />
              <ModelOptions state={state} />
            </select>
          </Row>
          <Row label="Your thinking level">
            <select
              className={CONTROL}
              value={own.thinking ?? ""}
              onChange={(e) =>
                changeOwn({
                  thinking: (e.target.value || undefined) as
                    | Thinking
                    | undefined,
                })
              }
            >
              <option value="">Shared: {THINKING[form.thinking]}</option>
              <ThinkingOptions />
            </select>
          </Row>
        </AdminOnly>
        <ExtensionsSetting
          extensions={state.extensions}
          on={own.extensionsOn ?? []}
          onChange={(on) =>
            changeOwn({ extensionsOn: on.length > 0 ? on : undefined })
          }
        />
      </Group>

      <Group
        title="For everyone"
        help="Saved with the initiative and shared through Git."
      >
        <AdminOnly className="divide-y divide-[var(--border-subtle)]">
          <Row label="Use this role">
            <input
              type="checkbox"
              className={CHECKBOX}
              checked={form.active}
              onChange={(e) => change({ active: e.target.checked })}
            />
          </Row>
          <Row label="Model" help="Each person can use another one.">
            <select
              className={CONTROL}
              value={form.model}
              onChange={(e) => change({ model: e.target.value })}
            >
              <option value="">No model yet</option>
              <SavedModelOption state={state} model={form.model} />
              <ModelOptions state={state} />
            </select>
          </Row>
          <Row
            label="Thinking"
            help="More thinking helps with hard work. It is slower and costs more."
          >
            <select
              className={CONTROL}
              value={form.thinking}
              onChange={(e) => change({ thinking: e.target.value as Thinking })}
            >
              <ThinkingOptions />
            </select>
          </Row>
          <Row
            label="Allow shell commands"
            help="With a shell, the agent can do anything that you can do on this machine."
          >
            <input
              type="checkbox"
              className={CHECKBOX}
              checked={form.shell}
              onChange={(e) => change({ shell: e.target.checked })}
            />
          </Row>
          <Row
            label="Minimum instances"
            help="These run even without a task, so work starts right away. An instance without a task costs nothing."
          >
            <input
              type="number"
              min={0}
              max={form.max}
              required
              className={CONTROL}
              value={form.min}
              onChange={(e) => change({ min: Number(e.target.value) })}
            />
          </Row>
          <Row
            label="Maximum instances"
            help="More start when tasks are waiting, up to this number."
          >
            <input
              type="number"
              min={Math.max(1, form.min)}
              max={16}
              required
              className={CONTROL}
              value={form.max}
              onChange={(e) => change({ max: Number(e.target.value) })}
            />
          </Row>
          <Row
            label="Idle minutes"
            help="A follow-up within this time continues with what the instance knows. After it, the context is cleared, and an instance above the minimum stops."
          >
            <input
              type="number"
              min={0}
              required
              className={CONTROL}
              value={form.idleMinutes}
              onChange={(e) => change({ idleMinutes: Number(e.target.value) })}
            />
          </Row>
          <Row
            label="Cost limit for each task, in dollars"
            help={
              model &&
              (!info || info.price === "unknown") &&
              state.models.length > 0
                ? "This limit cannot work, because the price of the model is unknown."
                : "The agent stops there and asks you. Leave it empty for no limit."
            }
          >
            <input
              type="number"
              min={0.05}
              step="0.05"
              className={CONTROL}
              value={form.costLimit ?? ""}
              onChange={(e) =>
                change({
                  costLimit:
                    e.target.value === "" ? null : Number(e.target.value),
                })
              }
            />
          </Row>
          <Row
            label="Max context tokens"
            help={`Context ceiling for compaction and warm reuse. Leave empty for the default (${DEFAULT_MAX_CONTEXT_TOKENS.toLocaleString()}).`}
          >
            <input
              type="number"
              min={1000}
              step={10000}
              placeholder={String(DEFAULT_MAX_CONTEXT_TOKENS)}
              className={CONTROL}
              value={form.maxContextTokens ?? ""}
              onChange={(e) =>
                change({
                  maxContextTokens:
                    e.target.value === "" ? null : Number(e.target.value),
                })
              }
            />
          </Row>
          <OutputSettings agent={agent} form={form} onChange={change} />
        </AdminOnly>
        <SkillsSetting
          skills={state.skills}
          off={form.skillsOff}
          onChange={(skillsOff) => change({ skillsOff })}
        />
        <McpToolsSetting
          servers={state.mcpServers}
          value={form.mcpTools}
          onChange={(mcpTools) => change({ mcpTools })}
          onOpenConnections={onOpenConnections}
        />
        <div className="space-y-3 py-3">
          <AdminOnly>
            <label className="block">
              <span className="block text-sm font-semibold">
                Additional instructions
              </span>
              <span className="at-text-support mt-0.5 mb-2 block text-xs">
                Added to the system instructions, for this role in this
                initiative.
              </span>
              <textarea
                rows={3}
                className="at-input field-sizing-content max-h-80 min-h-20 w-full p-2 text-sm"
                placeholder="For example: write in British English."
                value={form.additionalInstructions}
                onChange={(e) =>
                  change({ additionalInstructions: e.target.value })
                }
              />
            </label>
          </AdminOnly>
          <details className="text-xs">
            <summary className="cursor-pointer font-semibold">
              Show the system instructions
            </summary>
            <p className="at-subtle mt-2 border p-3 text-sm">
              {agent.systemInstructions}
            </p>
            <p className="at-text-support mt-1">
              {from} defines these. The agent also follows the AGENTS.md of your
              project.
            </p>
          </details>
        </div>
      </Group>
      <div className="at-border-subtle flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        <p className="at-text-support mr-auto text-xs" role="status">
          {problem ||
            (justSaved
              ? "Saved. It applies from the next task on."
              : changed
                ? "Not saved yet"
                : "")}
        </p>
        <button
          type="button"
          disabled={!changed}
          className="at-btn-secondary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
          onClick={clear}
        >
          Discard
        </button>
        <button
          type="submit"
          disabled={!changed}
          className="at-btn-primary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </form>
  );
}
