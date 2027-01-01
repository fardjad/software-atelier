import { useState } from "react";
import { READING_AND_COMMENTING } from "../../../model/index.ts";
import {
  ACCESS_PATH,
  type AccessOverview,
  type ChangePerson,
  type PersonView,
  type RightsView,
} from "../../protocol/access.ts";
import { FormDialog, NameField, NewLinkDialog } from "./issue-dialogs.tsx";
import { describeLimits, KeyList } from "./KeyList.tsx";
import type { Issued } from "./KeysAndPeople.tsx";
import { LimitsFields } from "./LimitsFields.tsx";
import { PermissionEditor } from "./PermissionEditor.tsx";
import { send } from "./session.ts";

type Doing = "change" | "link" | "make-admin" | "remove-admin" | "remove";

/** Everybody with access, and what an admin can do about each of them. */
export function PeopleList({
  overview,
  onIssued,
  onChanged,
}: {
  readonly overview: AccessOverview;
  readonly onIssued: (issued: Issued) => void;
  readonly onChanged: () => Promise<void>;
}) {
  const [doing, setDoing] = useState<{
    readonly what: Doing;
    readonly person: PersonView;
  } | null>(null);
  const close = () => setDoing(null);
  const people = [...overview.people].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  return (
    <>
      <ul className="at-surface border">
        {people.map((person) => {
          const isYou = person.id === overview.me.id;
          /** By an admin here, and not only by the extension that signs people in. */
          const isNamed = !person.sso && !person.isShutOut;
          const action = (what: Doing, label: string) => (
            <button
              type="button"
              aria-label={`${label}: ${person.name}`}
              className="at-btn-secondary px-2.5 py-1 text-xs"
              onClick={() => setDoing({ what, person })}
            >
              {label}
            </button>
          );
          return (
            <li
              key={person.id}
              className="at-border-subtle space-y-2 border-t p-3 first:border-t-0"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold break-words">
                    {person.name}
                    {isYou && (
                      <span className="at-text-support font-normal">
                        {" "}
                        (you)
                      </span>
                    )}
                  </p>
                  <p className="at-text-support text-xs">
                    {describePerson(overview, person)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {!person.isShutOut && action("change", "Change")}
                  {!isYou && isNamed && action("link", "New link")}
                  {isNamed && person.isAdmin
                    ? action("remove-admin", "Remove as admin")
                    : action("make-admin", "Make admin")}
                  {action("remove", "Remove")}
                </div>
              </div>
              {!isYou && (
                <details>
                  <summary className="at-text-support cursor-pointer text-xs">
                    Keys
                  </summary>
                  <div className="mt-2">
                    <KeyList
                      overview={overview}
                      person={person.id}
                      onChanged={onChanged}
                    />
                  </div>
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {doing?.what === "change" && (
        <ChangePersonDialog
          {...doing}
          overview={overview}
          onChanged={onChanged}
          onClose={close}
        />
      )}
      {doing?.what === "link" && (
        <NewLinkDialog
          {...doing}
          overview={overview}
          onIssued={(issued) => {
            close();
            onIssued(issued);
          }}
          onClose={close}
        />
      )}
      {doing?.what === "remove-admin" && (
        <RemoveAdminDialog
          {...doing}
          overview={overview}
          onChanged={onChanged}
          onClose={close}
        />
      )}
      {(doing?.what === "make-admin" || doing?.what === "remove") && (
        <SureDialog
          what={doing.what}
          person={doing.person}
          isYou={doing.person.id === overview.me.id}
          comesBack={doing.person.sso ? overview.sso?.chosen?.title : undefined}
          onChanged={onChanged}
          onClose={close}
        />
      )}
    </>
  );
}

interface PersonDialogProps {
  readonly person: PersonView;
  readonly overview: AccessOverview;
  readonly onChanged: () => Promise<void>;
  readonly onClose: () => void;
}

const urlOf = ({ id }: PersonView) => `${ACCESS_PATH}/people/${id}`;

function ChangePersonDialog({
  person,
  overview,
  onChanged,
  onClose,
}: PersonDialogProps) {
  const [name, setName] = useState(person.name);
  const [rights, setRights] = useState<RightsView>(person.rights);
  const [block, setBlock] = useState(person.sso?.block ?? []);
  return (
    <FormDialog
      title={`Change ${person.name}`}
      component="change-person"
      submit="Save"
      onClose={onClose}
      onSubmit={async () => {
        await send("PATCH", urlOf(person), {
          ...(name === person.name ? {} : { name }),
          ...(person.sso ? {} : { rights }),
        } satisfies ChangePerson);
        if (person.sso) await send("PUT", `${urlOf(person)}/block`, { block });
        await onChanged();
        onClose();
      }}
    >
      <NameField label="Name" value={name} onChange={setName} />
      {person.sso ? (
        <BlockEditor
          catalog={overview.catalog}
          block={block}
          isAdmin={person.isAdmin}
          onChange={setBlock}
        />
      ) : person.isAdmin ? (
        <>
          <p className="at-text-support">
            An admin can do anything in a browser. This limits only their
            command lines and programs.
          </p>
          <PermissionEditor
            catalog={overview.catalog}
            lists={rights.lists}
            onChange={(lists) => setRights({ lists })}
          />
        </>
      ) : (
        <LimitsFields
          {...overview}
          value={rights}
          endLabel="Their access ends on (optional)"
          onChange={setRights}
        />
      )}
    </FormDialog>
  );
}

/** For somebody whom an extension signs in. It gives, and an admin here can only take away. */
function BlockEditor({
  catalog,
  block,
  isAdmin,
  onChange,
}: {
  readonly catalog: AccessOverview["catalog"];
  readonly block: readonly string[];
  readonly isAdmin: boolean;
  readonly onChange: (block: readonly string[]) => void;
}) {
  return (
    <fieldset className="space-y-1.5" data-atelier-component="block-editor">
      <legend className="mb-1.5 font-semibold">Turned off here</legend>
      <p className="at-text-support text-xs leading-relaxed">
        The extension that signs people in says what they may do. What you
        select here, they may not do, whatever it says.
        {isAdmin &&
          " It makes this person an admin, so this limits only their command lines and programs."}
      </p>
      {catalog.permissions.map(({ name, description }) => (
        <label key={name} className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0"
            checked={block.includes(name)}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? [...block, name]
                  : block.filter((other) => other !== name),
              )
            }
          />
          <span>{description}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** What somebody may do now, and who says so. */
function describePerson(
  overview: AccessOverview,
  { isAdmin, isShutOut, rights, sso }: PersonView,
): string {
  const title = overview.sso?.chosen?.title ?? "the extension";
  if (isShutOut) {
    return `No access while ${title} signs people in. They can sign in there as a new person.`;
  }
  if (sso?.access === "refused") return `${title} does not let them in now`;
  if (sso?.access === "no-answer") {
    return `${title} does not say what they may do, so they do not get in now`;
  }
  const may = describeLimits(overview, rights);
  const by = sso ? ` through ${title}` : "";
  return isAdmin
    ? `Admin${by}. Command lines and programs: ${may}`
    : `${may}${by && `,${by}`}`;
}

function RemoveAdminDialog({
  person,
  overview,
  onChanged,
  onClose,
}: PersonDialogProps) {
  const [rights, setRights] = useState<RightsView>({
    lists: READING_AND_COMMENTING,
  });
  const isYou = person.id === overview.me.id;
  return (
    <FormDialog
      title={isYou ? "Stop being an admin?" : `Remove ${person.name} as admin?`}
      component="remove-admin"
      submit="Remove as admin"
      onClose={onClose}
      onSubmit={async () => {
        await send("DELETE", `${urlOf(person)}/admin`, { rights });
        await onChanged();
        onClose();
      }}
    >
      <p>
        {!overview.sso?.chosen &&
          `${isYou ? "You keep" : "They keep"} access with what you choose here. `}
        The keys of {isYou ? "your" : "their"} controllers end, and so do the
        links that {isYou ? "you" : "they"} made and nobody used yet.
      </p>
      {overview.sso?.chosen ? (
        <p>
          After that, {overview.sso.chosen.title} says what{" "}
          {isYou ? "you" : "they"} may do. {isYou ? "If you" : "If they"} never
          signed in there, all {isYou ? "your" : "their"} keys end.
        </p>
      ) : (
        <LimitsFields
          {...overview}
          value={rights}
          endLabel="The access ends on (optional)"
          onChange={setRights}
        />
      )}
    </FormDialog>
  );
}

function SureDialog({
  what,
  person,
  isYou,
  comesBack,
  onChanged,
  onClose,
}: Omit<PersonDialogProps, "overview"> & {
  readonly what: "make-admin" | "remove";
  readonly isYou: boolean;
  /** Who lets them sign in again. */
  readonly comesBack: string | undefined;
}) {
  const isRemoval = what === "remove";
  return (
    <FormDialog
      title={
        isRemoval
          ? isYou
            ? "Remove yourself?"
            : `Remove ${person.name}?`
          : `Make ${person.name} an admin?`
      }
      component={what}
      submit={isRemoval ? "Remove" : "Make admin"}
      onClose={onClose}
      onSubmit={async () => {
        await (isRemoval
          ? send("DELETE", urlOf(person))
          : send("PUT", `${urlOf(person)}/admin`));
        await onChanged();
        onClose();
      }}
    >
      <p className="leading-relaxed">
        {isRemoval
          ? `${isYou ? "Your" : "Their"} access ends now, with all of ${isYou ? "your" : "their"} keys for this workspace. What ${isYou ? "you" : "they"} wrote stays.`
          : "An admin can do anything in this workspace, also to you: remove you, end your keys, and change what the agents may do. They can also run code on the machine of Atelier, because they can allow extensions."}
      </p>
      {isRemoval && comesBack && (
        <p className="leading-relaxed">
          They can sign in again as long as {comesBack} lets them in. To keep
          them out, take away their access there.
        </p>
      )}
    </FormDialog>
  );
}
