import { useState } from "react";
import {
  type AgentsState,
  type Role,
  type RoleAccess,
  settingsOf,
} from "../../protocol/agents.ts";
import { AdminOnly } from "../access/AdminOnly.tsx";
import { PermissionEditor } from "../access/PermissionEditor.tsx";
import { allowRole, changeRoleLists } from "../api.ts";
import { WARNING } from "./shared.tsx";

/** What a role may do in Atelier. */
export function RolePermissions({
  state,
  role,
}: {
  readonly state: AgentsState;
  readonly role: Role;
}) {
  const access = state.roleAccess[role.id];
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const catalog = state.permissionCatalog;
  if (!access || !catalog) return null;
  const run = (change: () => Promise<void>) => {
    setBusy(true);
    setProblem("");
    change()
      .catch((err: Error) => setProblem(`Not saved: ${err.message}`))
      .finally(() => setBusy(false));
  };
  return (
    <section
      aria-label="What it may do"
      className="at-surface space-y-3 border p-4"
      data-atelier-component="role-permissions"
    >
      <div>
        <h3 className="text-base font-bold">What it may do</h3>
        <p className="at-text-support text-xs">
          In this initiative. A change counts at once and is shared through Git,
          where others allow it on their own machine.
        </p>
      </div>
      {access.waiting.length > 0 && (
        <Waiting
          access={access}
          busy={busy}
          onAllow={(seen) => run(() => allowRole(role.id, seen))}
        />
      )}
      {access.shellBlocks.length > 0 && (
        <ShellBlocked access={access} role={role} />
      )}
      <AdminOnly className="space-y-3 text-sm">
        <PermissionEditor
          catalog={catalog}
          lists={access.lists}
          waiting={access.waiting.map(({ name }) => name)}
          onChange={(next) =>
            run(() => changeRoleLists(role.id, access.lists, next))
          }
        />
        {access.isChanged && (
          <button
            type="button"
            disabled={busy}
            className="at-btn-secondary px-2.5 py-1 text-xs"
            onClick={() =>
              run(() => changeRoleLists(role.id, access.lists, null))
            }
          >
            Go back to the default
          </button>
        )}
      </AdminOnly>
      {settingsOf(state, role.id)?.shell && (
        <p className="at-text-muted text-xs">
          This is about Atelier. A shell, MCP tools, and extensions of Pi can do
          more than this, because they run as you.
        </p>
      )}
      <p
        role="status"
        className="text-xs"
        style={{ color: "var(--danger-text)" }}
      >
        {problem}
      </p>
    </section>
  );
}

function Waiting({
  access: { waiting },
  busy,
  onAllow,
}: {
  readonly access: RoleAccess;
  readonly busy: boolean;
  readonly onAllow: (seen: readonly string[]) => void;
}) {
  return (
    <div role="alert" className="space-y-2 border p-3 text-sm" style={WARNING}>
      <p>
        The shared file of this role asks for more, for example after a{" "}
        <code>git pull</code>. This does not count until an admin allows it:
      </p>
      <ul className="list-disc pl-5">
        {waiting.map(({ name, description }) => (
          <li key={name}>{description}</li>
        ))}
      </ul>
      <AdminOnly>
        <button
          type="button"
          disabled={busy}
          className="at-btn-secondary px-2.5 py-1 text-xs font-semibold"
          onClick={() => onAllow(waiting.map(({ name }) => name))}
        >
          Allow this
        </button>
      </AdminOnly>
    </div>
  );
}

function ShellBlocked({
  access: { shellBlocks },
  role,
}: {
  readonly access: RoleAccess;
  readonly role: Role;
}) {
  return (
    <div className="space-y-2 border p-3 text-sm" style={WARNING}>
      <p>
        The shell of the {role.name.toLowerCase()} is blocked. It runs as you,
        so it could use a key of your command line that may do more than this
        role:
      </p>
      <ul className="list-disc pl-5">
        {shellBlocks.map(({ key, more }, i) => (
          <li key={key ? `${key.person} ${key.name}` : i}>
            {key ? (
              <>
                The key “{key.name}” of {key.person}
              </>
            ) : (
              "A key of an admin"
            )}{" "}
            may also:
            <ul className="list-disc pl-5">
              {more.map(({ name, description }) => (
                <li key={name}>{description}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p>
        Turn the shell off below, allow the role the same, or take it from the
        key. Its other tools work.
      </p>
    </div>
  );
}
