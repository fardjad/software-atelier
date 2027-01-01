import { useState } from "react";
import type {
  Gainer,
  LeftOut,
  NewPermission,
  NewPermissions,
} from "../../../application/access/index.ts";
import { ACCESS_PATH } from "../../protocol/access.ts";
import { send } from "../access/session.ts";
import { useTask } from "../access/use-task.tsx";
import { WARNING } from "../agents/shared.tsx";
import { Dialog } from "../components/Dialog.tsx";

export const fetchNewPermissions = (): Promise<NewPermissions | null> =>
  send("GET", `${ACCESS_PATH}/new-permissions`);

const nameOf = ({ permission, ref }: LeftOut) =>
  JSON.stringify([permission, ref]);

/** Asks who gets what an extension adds. Until an admin confirms it, nobody has it. */
export function NewPermissionsDialog({
  waiting,
  onChanged,
  onClose,
}: {
  readonly waiting: NewPermissions;
  readonly onChanged: () => Promise<void>;
  readonly onClose: () => void;
}) {
  const [leftOut, setLeftOut] = useState<readonly LeftOut[]>([]);
  const { busy, problem, run } = useTask();
  const names = new Set(leftOut.map(nameOf));
  const isOut = (permission: string, ref: string) =>
    names.has(nameOf({ permission, ref }));
  return (
    <Dialog
      title="Who gets these permissions?"
      onClose={onClose}
      component="new-permissions"
    >
      <p className="at-text-support leading-relaxed">
        Extensions add them. Until you confirm this, nobody has them. If you
        leave somebody out, the permission goes on their block list. The browser
        of an admin can do everything.
      </p>
      <ul className="space-y-3">
        {waiting.permissions.map((permission) => (
          <PermissionItem
            key={permission.name}
            permission={permission}
            isOut={(ref) => isOut(permission.name, ref)}
            onChange={(ref, gets) => {
              const one = { permission: permission.name, ref };
              setLeftOut(
                gets
                  ? leftOut.filter((l) => nameOf(l) !== nameOf(one))
                  : [...leftOut, one],
              );
            }}
          />
        ))}
      </ul>
      {problem && (
        <>
          {problem}
          <button
            type="button"
            className="at-btn-secondary self-start px-2.5 py-1 text-xs"
            onClick={() => run(onChanged)}
          >
            Look again
          </button>
        </>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className="at-btn-secondary px-3 py-1.5"
          onClick={onClose}
        >
          Later
        </button>
        <button
          type="button"
          disabled={busy}
          className="at-btn-primary px-3 py-1.5 font-semibold disabled:opacity-40"
          onClick={() =>
            run(async () => {
              await send("POST", `${ACCESS_PATH}/new-permissions`, {
                version: waiting.version,
                leftOut,
              });
              await onChanged();
            })
          }
        >
          Confirm
        </button>
      </div>
    </Dialog>
  );
}

function PermissionItem({
  permission: { name, description, gainers, shells },
  isOut,
  onChange,
}: {
  readonly permission: NewPermission;
  readonly isOut: (ref: string) => boolean;
  readonly onChange: (ref: string, gets: boolean) => void;
}) {
  /** A key never has more than its person. */
  const isOutWithPerson = (one: Gainer) =>
    one.kind === "key" && isOut(one.personRef);
  const stronger = gainers.filter(
    (one) =>
      one.kind === "key" &&
      one.blocksShells &&
      !isOut(one.ref) &&
      !isOutWithPerson(one),
  );
  const blocked =
    stronger.length === 0
      ? []
      : [
          ...shells,
          ...gainers.filter(
            (one) => one.kind === "role" && one.hasShell && isOut(one.ref),
          ),
        ];
  return (
    <li className="at-border space-y-2 border p-3">
      <p>
        <span className="font-semibold">{description}</span>{" "}
        <code className="at-text-muted text-xs">{name}</code>
      </p>
      {gainers.length === 0 ? (
        <p className="at-text-support text-xs">
          Nobody gets it now. You can give it to somebody later.
        </p>
      ) : (
        <fieldset className="space-y-1.5">
          <legend className="sr-only">Who gets it</legend>
          {gainers.map((one) => (
            <label key={one.ref} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0"
                checked={!isOut(one.ref) && !isOutWithPerson(one)}
                disabled={isOutWithPerson(one)}
                onChange={(e) => onChange(one.ref, e.target.checked)}
              />
              <span>{describe(one)}</span>
            </label>
          ))}
        </fieldset>
      )}
      {blocked.length > 0 && (
        <p role="status" className="border p-2 text-xs" style={WARNING}>
          This blocks the shell of{" "}
          {blocked.map((role) => `${role.name}${whereOf(role)}`).join(", ")},
          because a command line of an admin may then do more than the role.
        </p>
      )}
    </li>
  );
}

const whereOf = (role: object): string =>
  "initiative" in role ? ` in ${role.initiative}` : "";

function describe(one: Gainer): string {
  if (one.kind === "person") {
    return one.isAdmin
      ? `${one.name}, for command lines and programs`
      : one.name;
  }
  return one.kind === "key"
    ? `The key "${one.name}" of ${one.person}`
    : `The role ${one.name}${whereOf(one)}`;
}
