/** The dialogs that make a key, a link for another browser, or an invitation. */
import { type ReactNode, useId, useState } from "react";
import { EVERYTHING, READING_AND_COMMENTING } from "../../../model/index.ts";
import {
  ACCESS_PATH,
  type AccessOverview,
  type Invite,
  type MakeKey,
  type MakeLink,
  type NewKey,
  type NewLink,
  type RightsView,
} from "../../protocol/access.ts";
import { Dialog } from "../components/Dialog.tsx";
import type { Issued } from "./KeysAndPeople.tsx";
import { DateField, inOneYear, LimitsFields } from "./LimitsFields.tsx";
import { post } from "./session.ts";
import { useTask } from "./use-task.tsx";

interface IssueProps {
  readonly overview: AccessOverview;
  readonly onIssued: (issued: Issued) => void;
  readonly onClose: () => void;
}

/** A dialog with fields, a button that does it, and what went wrong. */
export function FormDialog({
  title,
  component,
  submit,
  onSubmit,
  onClose,
  children,
}: {
  readonly title: string;
  readonly component: string;
  readonly submit: string;
  readonly onSubmit: () => Promise<unknown>;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const { busy, problem, run } = useTask();
  return (
    <Dialog title={title} onClose={onClose} component={component}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          run(onSubmit);
        }}
      >
        {children}
        {problem}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="at-btn-secondary px-3 py-1.5"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="at-btn-primary px-3 py-1.5 font-semibold disabled:opacity-40"
          >
            {submit}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function NameField({
  label,
  value,
  onChange,
  children,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-semibold">
        {label}
      </label>
      <input
        id={id}
        required
        maxLength={80}
        autoComplete="off"
        className="at-input h-9 w-full px-2"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {children}
    </div>
  );
}

/** For yourself, or as an admin for somebody else. */
function PersonField({
  overview,
  value,
  onlyAdmins = false,
  onChange,
}: {
  readonly overview: AccessOverview;
  readonly value: string;
  readonly onlyAdmins?: boolean;
  readonly onChange: (id: string) => void;
}) {
  const id = useId();
  const { me, people } = overview;
  const choices = people.filter((p) => !onlyAdmins || p.isAdmin);
  if (!me.isAdmin || choices.length < 2) return null;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-semibold">
        For
      </label>
      <select
        id={id}
        className="at-input h-9 px-2"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {choices.map((person) => (
          <option key={person.id} value={person.id}>
            {person.name}
            {person.id === me.id ? " (you)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

const KINDS: readonly {
  readonly kind: MakeKey["kind"];
  readonly title: string;
  readonly about: string;
}[] = [
  {
    kind: "cli",
    title: "The command line",
    about: "For the atelier command, and all agents on a machine that use it.",
  },
  {
    kind: "client",
    title: "Another program",
    about: "For a script or a tool that calls the web app itself.",
  },
  {
    kind: "controller",
    title: "A controller",
    about: "For atelier controller on a machine without a password store.",
  },
];

export function NewKeyDialog({ overview, onIssued, onClose }: IssueProps) {
  const [kind, setKind] = useState<MakeKey["kind"]>("cli");
  const [name, setName] = useState("");
  const [person, setPerson] = useState(overview.me.id);
  const [limits, setLimits] = useState<RightsView>({ lists: EVERYTHING });
  const [expiresAt, setExpiresAt] = useState<string | undefined>(inOneYear);
  const { isAdmin } = overview.me;
  return (
    <FormDialog
      title="Make a key"
      component="new-key"
      submit="Make the key"
      onClose={onClose}
      onSubmit={async () => {
        const made = await post<NewKey>(`${ACCESS_PATH}/keys`, {
          kind,
          name,
          person,
          ...(kind === "controller" ? {} : { limits }),
          ...(expiresAt ? { expiresAt } : {}),
        } satisfies MakeKey);
        onIssued({ ...made, kind });
      }}
    >
      <fieldset className="space-y-1.5">
        <legend className="mb-1.5 font-semibold">What uses it</legend>
        {KINDS.filter((k) => isAdmin || k.kind !== "controller").map((k) => (
          <label key={k.kind} className="flex items-start gap-2">
            <input
              type="radio"
              name="kind"
              className="mt-0.5"
              checked={kind === k.kind}
              onChange={() => {
                setKind(k.kind);
                setLimits({
                  lists:
                    k.kind === "client" ? READING_AND_COMMENTING : EVERYTHING,
                });
                const owner = overview.people.find((p) => p.id === person);
                if (k.kind === "controller" && !owner?.isAdmin) {
                  setPerson(overview.me.id);
                }
              }}
            />
            <span>
              {k.title}
              <span className="at-text-support block text-xs">{k.about}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <NameField label="Name of the key" value={name} onChange={setName}>
        <p className="at-text-support text-xs">
          For example the machine or the program, so that you know it later.
        </p>
      </NameField>
      <PersonField
        overview={overview}
        value={person}
        onlyAdmins={kind === "controller"}
        onChange={setPerson}
      />
      {kind === "controller" ? (
        <p className="at-text-support">
          It can only run the built-in agents. What each role may do is under
          Agents.
        </p>
      ) : (
        <>
          <LimitsFields {...overview} value={limits} onChange={setLimits} />
          <p className="at-text-support text-xs">
            It never gets admin rights, and never more than its person has.
          </p>
        </>
      )}
      <DateField label="Ends on" value={expiresAt} onChange={setExpiresAt} />
    </FormDialog>
  );
}

export function NewLinkDialog({
  overview,
  person: forPerson,
  onIssued,
  onClose,
}: IssueProps & {
  /** Without it, for yourself. */
  readonly person?: AccessOverview["people"][number];
}) {
  const [limits, setLimits] = useState<RightsView>({ lists: EVERYTHING });
  const [inAYear] = useState(inOneYear);
  const [keyExpiresAt, setEnd] = useState<string | undefined>(inAYear);
  const isAdmin = forPerson ? forPerson.isAdmin : overview.me.isAdmin;
  return (
    <FormDialog
      title={
        forPerson
          ? `Make a link for ${forPerson.name}`
          : "Sign in another browser"
      }
      component="new-link"
      submit="Make the link"
      onClose={onClose}
      onSubmit={async () =>
        onIssued(
          await post<NewLink>(`${ACCESS_PATH}/links`, {
            ...(forPerson ? { person: forPerson.id } : {}),
            limits,
            // A browser that somebody limited makes no keys that work longer.
            ...(keyExpiresAt && keyExpiresAt !== inAYear
              ? { keyExpiresAt }
              : {}),
          } satisfies MakeLink),
        )
      }
    >
      <p>
        Open the link in the other browser. It works once, in the next 10
        minutes, and signs in as {forPerson?.name ?? "you"}.
      </p>
      {isAdmin ? (
        <p className="at-text-support">
          The browser of an admin can do anything.
        </p>
      ) : (
        <LimitsFields {...overview} value={limits} onChange={setLimits} />
      )}
      <DateField
        label="The browser is signed in until"
        value={keyExpiresAt}
        onChange={setEnd}
      />
    </FormDialog>
  );
}

export function InviteDialog({ overview, onIssued, onClose }: IssueProps) {
  const [known, setKnown] = useState("");
  const [name, setName] = useState("");
  const [rights, setRights] = useState<RightsView>({
    lists: READING_AND_COMMENTING,
  });
  const field = useId();
  return (
    <FormDialog
      title="Invite somebody"
      component="invite"
      submit="Make the invitation"
      onClose={onClose}
      onSubmit={async () =>
        onIssued(
          await post<NewLink>(`${ACCESS_PATH}/people`, {
            who: known ? { person: known } : { name },
            rights,
          } satisfies Invite),
        )
      }
    >
      <p>
        You get a link to give to them. It works once, in the next 24 hours, and
        only then they have access.
      </p>
      {overview.others.length > 0 && (
        <div className="space-y-1.5">
          <label htmlFor={field} className="block font-semibold">
            Who
          </label>
          <select
            id={field}
            className="at-input h-9 px-2"
            value={known}
            onChange={(e) => setKnown(e.target.value)}
          >
            <option value="">Somebody new</option>
            {overview.others.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}, from another workspace
              </option>
            ))}
          </select>
        </div>
      )}
      {!known && (
        <NameField label="Their name" value={name} onChange={setName}>
          <p className="at-text-support text-xs">
            Others see it next to what they write. They can change it.
          </p>
        </NameField>
      )}
      <LimitsFields
        {...overview}
        value={rights}
        endLabel="Their access ends on (optional)"
        onChange={setRights}
      />
    </FormDialog>
  );
}
