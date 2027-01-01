import { useState } from "react";
import {
  ACCESS_PATH,
  type AccessOverview,
  type PersonView,
} from "../../protocol/access.ts";
import type { ChooseSso, SsoView } from "../../protocol/sso.ts";
import { FormDialog } from "./issue-dialogs.tsx";
import { send } from "./session.ts";

/** Whether an extension signs people in. Only there if one can, or did. */
export function SsoSection({
  overview,
  onChanged,
}: {
  readonly overview: AccessOverview;
  readonly onChanged: () => Promise<void>;
}) {
  const [asking, setAsking] = useState<SsoView | "off" | null>(null);
  const { chosen = null, available = [] } = overview.sso ?? {};
  const others = available.filter(({ id }) => id !== chosen?.id);
  return (
    <div className="space-y-3" data-atelier-component="sso">
      <div className="at-surface flex flex-wrap items-center justify-between gap-3 border p-3">
        <div>
          <p className="font-semibold">
            {chosen
              ? `People sign in with ${chosen.title}`
              : "People sign in with a link"}
          </p>
          {chosen && !chosen.isLoaded && (
            <p
              role="alert"
              className="text-xs"
              style={{ color: "var(--danger-text)" }}
            >
              The extension "{chosen.id}" is not loaded, so only the admins
              named here get in. Allow it, or fix it and start Atelier again.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {others.map((one) => (
            <button
              key={one.id}
              type="button"
              className="at-btn-secondary px-2.5 py-1.5 text-xs font-semibold"
              onClick={() => setAsking(one)}
            >
              {chosen ? `Change to ${one.title}` : `Use ${one.title}`}
            </button>
          ))}
          {chosen && (
            <button
              type="button"
              className="at-btn-secondary px-2.5 py-1.5 text-xs font-semibold"
              onClick={() => setAsking("off")}
            >
              Turn off
            </button>
          )}
        </div>
      </div>
      {asking && (
        <SwitchDialog
          next={asking === "off" ? null : asking}
          chosen={chosen}
          overview={overview}
          onChanged={onChanged}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}

function SwitchDialog({
  next,
  chosen,
  overview,
  onChanged,
  onClose,
}: {
  readonly next: SsoView | null;
  readonly chosen: SsoView | null;
  readonly overview: AccessOverview;
  readonly onChanged: () => Promise<void>;
  readonly onClose: () => void;
}) {
  const isNamed = ({ isAdmin, sso }: PersonView) => isAdmin && !sso;
  const me = overview.people.find(({ id }) => id === overview.me.id);
  const signedOut = overview.people.filter((person) => !isNamed(person));
  return (
    <FormDialog
      title={
        next
          ? `Let ${next.title} sign people in?`
          : `Stop signing in with ${chosen?.title}?`
      }
      component="switch-sso"
      submit={next ? `Use ${next.title}` : "Turn off"}
      onClose={onClose}
      onSubmit={async () => {
        await send("PUT", `${ACCESS_PATH}/sso`, {
          extension: next?.id ?? null,
        } satisfies ChooseSso);
        await onChanged();
        onClose();
      }}
    >
      <p className="leading-relaxed">
        All keys of everybody but the admins named here end now: browsers,
        command lines, and programs. Work that they sent and that has not
        started waits until somebody sends it again.
        {signedOut.length > 0 &&
          ` This is about ${signedOut.map(({ name }) => name).join(", ")}.`}
      </p>
      {next ? (
        <>
          <p className="leading-relaxed">
            From then on, {next.title} says who gets in and what they may do.
            Links work only for the admins named here. Whoever had access before
            signs in as a new person, because Atelier does not match people by
            their name.
          </p>
          <p className="leading-relaxed">
            The extension can also make people admins, who can run code on the
            machine of Atelier.
          </p>
        </>
      ) : (
        <p className="leading-relaxed">
          Whoever came through {chosen?.title} loses access, and Atelier forgets
          what you turned off for them. Invite those who still belong with a
          link.
        </p>
      )}
      {me && !isNamed(me) && (
        <p role="alert" style={{ color: "var(--danger-text)" }}>
          This also signs you out, because you are an admin only through{" "}
          {chosen?.title}. Let an admin make you one here first.
        </p>
      )}
    </FormDialog>
  );
}
