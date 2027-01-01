import { useState } from "react";
import {
  ACCESS_PATH,
  type AccessOverview,
  type ChangeKey,
  type KeyView,
  type RightsView,
} from "../../protocol/access.ts";
import { KEY_KINDS } from "./actor-names.ts";
import { FormDialog, NameField } from "./issue-dialogs.tsx";
import { KeyActivity } from "./KeyActivity.tsx";
import { LimitsFields, showDate } from "./LimitsFields.tsx";
import { describeLists } from "./PermissionEditor.tsx";
import { send } from "./session.ts";
import { useTask } from "./use-task.tsx";

/** The keys of one person. Those that do not work any more are folded away. */
export function KeyList({
  overview,
  person,
  onChanged,
}: {
  readonly overview: AccessOverview;
  readonly person: string;
  readonly onChanged: () => Promise<void>;
}) {
  const { busy, problem, run } = useTask();
  const [changing, setChanging] = useState<KeyView | null>(null);
  const isAdmin = overview.people.some((p) => p.id === person && p.isAdmin);
  const keys = overview.keys
    .filter((key) => key.person === person)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const working = keys.filter((key) => !key.ended);
  const ended = keys.filter((key) => key.ended);
  const endAll = (exceptThis: boolean) =>
    run(async () => {
      await send("POST", `${ACCESS_PATH}/end-keys`, { person, exceptThis });
      await onChanged();
    });
  const items = (some: readonly KeyView[]) => (
    <ul className="at-surface border">
      {some.map((key) => (
        <KeyItem
          key={key.id}
          item={key}
          overview={overview}
          ofAdmin={isAdmin}
          busy={busy}
          onChange={() => setChanging(key)}
          onEnd={() =>
            run(async () => {
              await send("DELETE", `${ACCESS_PATH}/keys/${key.id}`);
              await onChanged();
            })
          }
        />
      ))}
    </ul>
  );
  const hasThis = working.some((key) => key.isThis);
  return (
    <div className="space-y-2">
      {working.length > 0 ? (
        items(working)
      ) : (
        <p className="at-text-muted">No key works.</p>
      )}
      {working.length > 1 && (
        <button
          type="button"
          disabled={busy}
          className="at-btn-secondary px-2.5 py-1 text-xs"
          onClick={() => endAll(hasThis)}
        >
          {hasThis ? "End all keys but this one" : "End all keys"}
        </button>
      )}
      {ended.length > 0 && (
        <details>
          <summary className="at-text-support cursor-pointer text-xs">
            {ended.length === 1
              ? "1 key that does not work any more"
              : `${ended.length} keys that do not work any more`}
          </summary>
          <div className="mt-2">{items(ended)}</div>
        </details>
      )}
      {problem}
      {changing && (
        <ChangeKeyDialog
          item={changing}
          overview={overview}
          ofAdmin={isAdmin}
          onChanged={onChanged}
          onClose={() => setChanging(null)}
        />
      )}
    </div>
  );
}

/** An admin may do anything in a browser, whatever the limits of its key say. */
const isUnlimited = (key: KeyView, ofAdmin: boolean) =>
  ofAdmin && key.kind === "user";

function KeyItem({
  item,
  overview,
  ofAdmin,
  busy,
  onChange,
  onEnd,
}: {
  readonly item: KeyView;
  readonly overview: AccessOverview;
  readonly ofAdmin: boolean;
  readonly busy: boolean;
  readonly onChange: () => void;
  readonly onEnd: () => void;
}) {
  const { limits, ended } = item;
  const owner = overview.people.find((p) => p.id === item.person)?.name;
  return (
    <li className="at-border-subtle flex flex-wrap items-start justify-between gap-3 border-t p-3 first:border-t-0">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-semibold break-words">
          {item.name}
          {item.isThis && (
            <span className="at-text-support font-normal"> (this browser)</span>
          )}
        </p>
        <p className="at-text-support text-xs">
          {KEY_KINDS[item.kind]}
          {". "}
          {item.kind === "controller"
            ? "Runs the built-in agents"
            : isUnlimited(item, ofAdmin)
              ? "Everything, as an admin"
              : limits && describeKey(overview, limits, ofAdmin ? null : owner)}
        </p>
        <p className="at-text-support text-xs">
          {ended ??
            `${item.lastUsedAt ? `Last used ${showDate(item.lastUsedAt)}` : "Not used yet"}. Ends ${showDate(item.expiresAt)}`}
          {item.madeBy && item.madeBy !== owner
            ? `. Made by ${item.madeBy}`
            : ""}
          {item.addresses.length > 0
            ? `. Used from ${item.addresses.join(", ")}`
            : ""}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {!ended && (
          <button
            type="button"
            aria-label={`Change ${item.name}`}
            className="at-btn-secondary px-2.5 py-1 text-xs"
            onClick={onChange}
          >
            Change
          </button>
        )}
        {item.canEnd && (
          <button
            type="button"
            disabled={busy}
            aria-label={`End ${item.name}`}
            title={
              ended
                ? "Work that was sent with it and has not started waits then"
                : undefined
            }
            className="at-btn-secondary px-2.5 py-1 text-xs"
            onClick={onEnd}
          >
            End
          </button>
        )}
      </div>
      <KeyActivity item={item} />
    </li>
  );
}

function ChangeKeyDialog({
  item,
  overview,
  ofAdmin,
  onChanged,
  onClose,
}: {
  readonly item: KeyView;
  readonly overview: AccessOverview;
  readonly ofAdmin: boolean;
  readonly onChanged: () => Promise<void>;
  readonly onClose: () => void;
}) {
  const [name, setName] = useState(item.name);
  const [limits, setLimits] = useState<RightsView | undefined>(item.limits);
  const canLimit = limits && !isUnlimited(item, ofAdmin);
  return (
    <FormDialog
      title={`Change "${item.name}"`}
      component="change-key"
      submit="Save"
      onClose={onClose}
      onSubmit={async () => {
        await send("PATCH", `${ACCESS_PATH}/keys/${item.id}`, {
          name,
          ...(canLimit ? { limits } : {}),
        } satisfies ChangeKey);
        await onChanged();
        onClose();
      }}
    >
      <NameField label="Name" value={name} onChange={setName} />
      {canLimit && (
        <>
          <LimitsFields {...overview} value={limits} onChange={setLimits} />
          <p className="at-text-support text-xs">
            The key itself stays the same, so nothing has to sign in again.
          </p>
        </>
      )}
    </FormDialog>
  );
}

/** A key of somebody who is no admin has at most what they have, whatever its limits say. */
const describeKey = (
  overview: AccessOverview,
  limits: RightsView,
  owner: string | null | undefined,
) => {
  const text = describeLimits(overview, limits);
  return owner ? text.replace(/^Everything/, `All that ${owner} may do`) : text;
};

/** For example "Read and comment, in 2 initiatives". */
export function describeLimits(
  { catalog }: AccessOverview,
  { lists, initiatives, endsAt }: RightsView,
): string {
  const where = initiatives
    ? `, in ${initiatives.length} ${initiatives.length === 1 ? "initiative" : "initiatives"}`
    : "";
  const until = endsAt ? `, until ${showDate(endsAt)}` : "";
  return `${describeLists(catalog, lists)}${where}${until}`;
}
