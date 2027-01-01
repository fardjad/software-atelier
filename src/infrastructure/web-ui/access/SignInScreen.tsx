import { type ReactNode, useEffect, useId, useState } from "react";
import type { LinkInfo } from "../../protocol/sign-in.ts";
import {
  SSO_START_PATH,
  type SsoProblemView,
  type SsoView,
} from "../../protocol/sso.ts";
import {
  codeIn,
  codeInAddress,
  previewLink,
  signIn,
  ssoOfPage,
  ssoProblemInAddress,
} from "./session.ts";

/** Shown instead of everything else until this browser has a key that works. */
export function SignInScreen({
  why,
  canRetry = false,
  onCancel,
}: {
  /** Why this browser is not signed in any more. */
  readonly why?: string | undefined;
  /** Whether the key of this browser can still be good. */
  readonly canRetry?: boolean | undefined;
  /** Set if this browser is signed in, and a new link is in its address. */
  readonly onCancel?: (() => void) | undefined;
}) {
  const [code, setCode] = useState(codeInAddress);
  return (
    <main
      className="at-page flex min-h-screen items-center justify-center p-6"
      data-atelier-component="sign-in"
    >
      <div className="at-surface w-full max-w-md space-y-4 border p-6 text-sm">
        <h1 className="text-lg font-semibold">Sign in to Atelier</h1>
        {why && !code && <p role="status">{why}</p>}
        {canRetry && !code && (
          <button
            type="button"
            className="at-btn-secondary block px-3 py-1.5 font-semibold"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        )}
        {code ? (
          <UseLink
            code={code}
            onOther={() => setCode(null)}
            onCancel={onCancel}
          />
        ) : (
          <SignInWithout onCode={setCode} />
        )}
      </div>
    </main>
  );
}

const SSO_PROBLEM_TEXTS: Readonly<Record<SsoProblemView, string>> = {
  refused:
    "You may not use this workspace. Ask an admin of it whether you should have access.",
  "no-answer":
    "Atelier could not find out whether you may use this workspace. Try again in a moment. If this goes on, tell an admin of it.",
  failed:
    "Signing in did not work. Try again. If this goes on, tell an admin of this workspace.",
};

/** What there is without a link: the extension that signs people in, if there is one. */
function SignInWithout({
  onCode,
}: {
  readonly onCode: (code: string) => void;
}) {
  const [sso, setSso] = useState<SsoView | null | undefined>();
  const [problem] = useState(ssoProblemInAddress);
  useEffect(() => {
    ssoOfPage().then(setSso, () => setSso(null));
  }, []);
  if (sso === undefined) return <p className="at-text-muted">Loading…</p>;
  if (sso === null) return <PasteLink onCode={onCode} />;
  return (
    <>
      {problem && <Problem>{SSO_PROBLEM_TEXTS[problem]}</Problem>}
      {sso.isLoaded ? (
        <a
          href={SSO_START_PATH}
          className="at-btn-primary inline-block px-3 py-1.5 font-semibold"
        >
          Sign in with {sso.title}
        </a>
      ) : (
        <Problem>
          {sso.title} signs people in here, and does not work now. Tell an admin
          of this workspace.
        </Problem>
      )}
      <details>
        <summary className="at-text-support cursor-pointer text-xs">
          Sign in with a link, as an admin
        </summary>
        <div className="mt-4 space-y-4">
          <PasteLink onCode={onCode} />
        </div>
      </details>
    </>
  );
}

/** Swaps the code only after a click, so that a program that opens links does not use it up. */
function UseLink({
  code,
  onOther,
  onCancel,
}: {
  readonly code: string;
  readonly onOther: () => void;
  readonly onCancel?: (() => void) | undefined;
}) {
  const [link, setLink] = useState<LinkInfo | null>(null);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useId();
  useEffect(() => {
    previewLink(code).then(
      (info) => {
        setLink(info);
        setName(info.name);
      },
      (err: Error) => setProblem(err.message),
    );
  }, [code]);

  if (!link) {
    return problem ? (
      <>
        <Problem>{problem}</Problem>
        <button
          type="button"
          className="at-btn-secondary px-3 py-1.5 font-semibold"
          onClick={onCancel ?? onOther}
        >
          {onCancel ? "Stay signed in" : "Use another link"}
        </button>
      </>
    ) : (
      <p className="at-text-muted">Looking at your link…</p>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setProblem("");
        signIn(code, link.asksForName ? name : undefined).catch(
          (err: Error) => {
            setBusy(false);
            setProblem(err.message);
          },
        );
      }}
    >
      {link.asksForName ? (
        <div className="space-y-1.5">
          <label htmlFor={field} className="block font-semibold">
            Your name
          </label>
          <input
            id={field}
            // biome-ignore lint/a11y/noAutofocus: It is the only thing to do on this page.
            autoFocus
            required
            maxLength={80}
            autoComplete="name"
            className="at-input h-9 w-full px-2"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="at-text-support text-xs">
            Others see it next to what you write and decide. You are the admin
            of this workspace.
          </p>
        </div>
      ) : (
        <p>
          This signs you in as <strong>{link.name}</strong>.
        </p>
      )}
      {link.replaces && <Replaces {...link.replaces} />}
      {problem && <Problem>{problem}</Problem>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="at-btn-primary px-3 py-1.5 font-semibold disabled:opacity-40"
        >
          Sign in
        </button>
        {onCancel && (
          <button
            type="button"
            className="at-btn-secondary px-3 py-1.5"
            onClick={onCancel}
          >
            Stay signed in as {link.replaces?.name ?? "before"}
          </button>
        )}
      </div>
    </form>
  );
}

function Replaces({ name, openLinks }: NonNullable<LinkInfo["replaces"]>) {
  return (
    <div className="at-subtle space-y-1 border p-3 text-xs">
      <p>
        This browser is signed in as {name} already. The new key replaces the
        one that it has.
      </p>
      {openLinks.length > 0 && (
        <p>
          The links that you made with it stop working:{" "}
          {openLinks.map((who) => `for ${who}`).join(", ")}.
        </p>
      )}
    </div>
  );
}

function PasteLink({ onCode }: { readonly onCode: (code: string) => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const field = useId();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const code = codeIn(text);
        if (code) onCode(code);
        else setProblem("This is no sign-in link. It contains #token=.");
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor={field} className="block font-semibold">
          Your sign-in link
        </label>
        <input
          id={field}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste it here"
          className="at-input h-9 w-full px-2"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setProblem("");
          }}
        />
      </div>
      {problem && <Problem>{problem}</Problem>}
      <button
        type="submit"
        className="at-btn-primary px-3 py-1.5 font-semibold"
      >
        Continue
      </button>
      <div className="at-text-support space-y-1.5 text-xs">
        <p>
          <strong>On your own machine:</strong> <code>atelier serve</code>{" "}
          prints a link when it starts. If it did not, stop it and run{" "}
          <code>atelier serve --bootstrap-token</code> in a terminal.
        </p>
        <p>
          <strong>In the workspace of somebody else:</strong> ask them for a
          link.
        </p>
      </div>
    </form>
  );
}

const Problem = ({ children }: { readonly children: ReactNode }) => (
  <p role="alert" style={{ color: "var(--danger-text)" }}>
    {children}
  </p>
);
