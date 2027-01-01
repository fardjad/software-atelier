import { type ReactNode, useCallback, useEffect, useState } from "react";
import {
  ACCESS_PATH,
  type AccessOverview,
  type NewKey,
  type NewLink,
} from "../../protocol/access.ts";
import type { Me } from "../../protocol/sign-in.ts";
import { Dialog } from "../components/Dialog.tsx";
import { openSocket } from "../socket.ts";
import { InviteDialog, NewKeyDialog, NewLinkDialog } from "./issue-dialogs.tsx";
import { KeyList } from "./KeyList.tsx";
import { PeopleList } from "./PeopleList.tsx";
import { ShownOnce } from "./ShownOnce.tsx";
import { SsoSection } from "./SsoSection.tsx";
import { send, signOut } from "./session.ts";
import { useTask } from "./use-task.tsx";

/** What the web app just made, which it shows only now. */
export type Issued = NewLink | (NewKey & { readonly kind: string });

type Asking = "link" | "key" | "invite" | "signing-key" | null;

/** The page where people manage their keys, and admins everybody's. */
export function KeysAndPeople({ me }: { readonly me: Me }) {
  const [overview, setOverview] = useState<AccessOverview | null>(null);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState<Asking>(null);
  const [issued, setIssued] = useState<Issued | null>(null);

  const load = useCallback(async () => {
    try {
      setOverview(await send<AccessOverview>("GET", ACCESS_PATH));
      setProblem("");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }, []);
  useEffect(() => {
    void load();
    return openSocket("/api/events", () => void load()).close;
  }, [load]);

  const show = (made: Issued) => {
    setAsking(null);
    setIssued(made);
    void load();
  };
  const close = () => setAsking(null);

  return (
    <main
      className="at-page min-h-screen p-6 text-sm"
      data-atelier-component="keys-and-people"
    >
      <div className="mx-auto max-w-3xl space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <a href="/" className="text-xs underline">
              Go to Atelier
            </a>
            <h1 className="mt-1 text-lg font-semibold">Keys and people</h1>
            <p className="at-text-support">
              You are signed in as {me.name}
              {me.isAdmin ? ", an admin" : ""}.
            </p>
          </div>
          <SignOut />
        </header>
        {problem && (
          <p role="alert" style={{ color: "var(--danger-text)" }}>
            {problem}
          </p>
        )}
        {overview && (
          <>
            <Section
              title="Your keys"
              about="Every browser, command line, and program that uses Atelier as you has a key of its own. End one if somebody else may have it."
              actions={
                <>
                  <Action onClick={() => setAsking("link")}>
                    Sign in another browser
                  </Action>
                  <Action onClick={() => setAsking("key")}>Make a key</Action>
                </>
              }
            >
              <KeyList
                overview={overview}
                person={overview.me.id}
                onChanged={load}
              />
            </Section>
            {overview.me.isAdmin && (
              <Section
                title="People"
                about="Everybody who has access to this workspace. An admin can do anything here, also to other admins."
                actions={
                  !overview.sso?.chosen && (
                    <Action onClick={() => setAsking("invite")}>
                      Invite somebody
                    </Action>
                  )
                }
              >
                <PeopleList
                  overview={overview}
                  onIssued={show}
                  onChanged={load}
                />
              </Section>
            )}
            {(overview.sso?.chosen || !!overview.sso?.available.length) && (
              <Section
                title="How people sign in"
                about="An extension can sign people in with the account that they have elsewhere, and say what they may do. Admins named here always get in."
              >
                <SsoSection overview={overview} onChanged={load} />
              </Section>
            )}
            {overview.links.length > 0 && (
              <Section
                title="Links that nobody used yet"
                about="Each one signs in whoever opens it first."
              >
                <OpenLinks overview={overview} onChanged={load} />
              </Section>
            )}
            {overview.me.isAdmin && (
              <Section
                title="Signing key"
                about="Atelier signs all keys with it. Make a new one if somebody could run commands on the machine of Atelier who should not have, because they may have copied it."
                actions={
                  <Action onClick={() => setAsking("signing-key")}>
                    Make a new signing key
                  </Action>
                }
              />
            )}
            {asking === "link" && (
              <NewLinkDialog
                overview={overview}
                onIssued={show}
                onClose={close}
              />
            )}
            {asking === "key" && (
              <NewKeyDialog
                overview={overview}
                onIssued={show}
                onClose={close}
              />
            )}
            {asking === "invite" && (
              <InviteDialog
                overview={overview}
                onIssued={show}
                onClose={close}
              />
            )}
          </>
        )}
        {asking === "signing-key" && <NewSigningKey onClose={close} />}
        {issued && (
          <ShownOnce issued={issued} onClose={() => setIssued(null)} />
        )}
      </div>
    </main>
  );
}

function Section({
  title,
  about,
  actions,
  children,
}: {
  readonly title: string;
  readonly about: string;
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-md">
          <h2 className="font-semibold">{title}</h2>
          <p className="at-text-support text-xs leading-relaxed">{about}</p>
        </div>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
      {children}
    </section>
  );
}

function Action({
  onClick,
  children,
}: {
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="at-btn-secondary px-2.5 py-1.5 text-xs font-semibold"
    >
      {children}
    </button>
  );
}

function SignOut() {
  const { busy, problem, run } = useTask();
  return (
    <div className="space-y-1 text-right">
      <button
        type="button"
        disabled={busy}
        onClick={() => run(signOut)}
        className="at-btn-secondary px-2.5 py-1.5 text-xs font-semibold"
      >
        Sign out
      </button>
      {problem}
    </div>
  );
}

function OpenLinks({
  overview,
  onChanged,
}: {
  readonly overview: AccessOverview;
  readonly onChanged: () => Promise<void>;
}) {
  const { busy, problem, run } = useTask();
  return (
    <>
      <ul className="at-surface border">
        {overview.links.map((link) => (
          <li
            key={link.id}
            className="at-border-subtle flex flex-wrap items-center justify-between gap-3 border-t p-3 first:border-t-0"
          >
            <div>
              <p className="font-semibold">
                {link.isInvitation ? "Invitation" : "Link"} for {link.person}
              </p>
              <p className="at-text-support text-xs">
                Made by {link.madeBy ?? "atelier serve"}. It works until{" "}
                {new Date(link.expiresAt).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
                .
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              aria-label={`Cancel the link for ${link.person}`}
              className="at-btn-secondary px-2.5 py-1 text-xs"
              onClick={() =>
                run(async () => {
                  await send(
                    "DELETE",
                    `${ACCESS_PATH}/links/${encodeURIComponent(link.id)}`,
                  );
                  await onChanged();
                })
              }
            >
              Cancel
            </button>
          </li>
        ))}
      </ul>
      {problem}
    </>
  );
}

function NewSigningKey({ onClose }: { readonly onClose: () => void }) {
  const { busy, problem, run } = useTask();
  return (
    <Dialog
      title="Make a new signing key?"
      onClose={onClose}
      component="new-signing-key"
    >
      <p className="leading-relaxed">
        This signs out everybody, also this browser. It ends every key of every
        workspace on the machine of Atelier: browsers, command lines, programs,
        and controllers. Work that they sent and that has not started waits.
      </p>
      <p className="leading-relaxed">
        To get back in, you need a new link. It appears only on the machine
        where <code>atelier serve</code> runs, so make sure that you can reach
        it.
      </p>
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
          type="button"
          disabled={busy}
          className="at-btn-primary px-3 py-1.5 font-semibold disabled:opacity-40"
          onClick={() =>
            run(async () => {
              await send("POST", `${ACCESS_PATH}/signing-key`);
              onClose();
            })
          }
        >
          Sign out everybody
        </button>
      </div>
    </Dialog>
  );
}
