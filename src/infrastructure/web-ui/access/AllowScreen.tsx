import { useId, useState } from "react";
import {
  ACCESS_REQUEST_PATH,
  type AccessToAllow,
} from "../../protocol/keys.ts";
import type { Me } from "../../protocol/sign-in.ts";
import { post } from "./session.ts";
import { useTask } from "./use-task.tsx";

/**
 * Where you type the code that a program shows. Nothing in Atelier leads somebody here by itself,
 * so that nobody allows what a stranger asked for.
 */
export function AllowScreen({ me }: { readonly me: Me }) {
  const [asked, setAsked] = useState<{
    readonly code: string;
    readonly access: AccessToAllow;
  } | null>(null);
  const [isDone, setDone] = useState(false);
  return (
    <main
      className="at-page flex min-h-screen items-center justify-center p-6"
      data-atelier-component="allow-access"
    >
      <div className="at-surface w-full max-w-md space-y-4 border p-6 text-sm">
        <h1 className="text-lg font-semibold">
          {isDone ? "Access allowed" : "Allow a program"}
        </h1>
        {isDone ? (
          <p role="status">
            The program gets its key now. You can close this page.
          </p>
        ) : asked ? (
          <Allow
            {...asked}
            me={me}
            onAllowed={() => setDone(true)}
            onCancel={() => setAsked(null)}
          />
        ) : (
          <EnterCode onFound={(code, access) => setAsked({ code, access })} />
        )}
        <a href="/" className="inline-block text-xs underline">
          Go to Atelier
        </a>
      </div>
    </main>
  );
}

function EnterCode({
  onFound,
}: {
  readonly onFound: (code: string, access: AccessToAllow) => void;
}) {
  const [code, setCode] = useState("");
  const { busy, problem, run } = useTask();
  const field = useId();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          onFound(
            code,
            await post<AccessToAllow>(`${ACCESS_REQUEST_PATH}/look`, { code }),
          );
        });
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor={field} className="block font-semibold">
          Code
        </label>
        <input
          id={field}
          // biome-ignore lint/a11y/noAutofocus: It is the only thing to do on this page.
          autoFocus
          required
          maxLength={20}
          autoComplete="off"
          spellCheck={false}
          placeholder="BCDF-GHJK"
          className="at-input h-10 w-full px-2 font-mono text-base uppercase tracking-widest"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <p className="at-text-support text-xs">
          <code>atelier auth request</code> prints it. Type only a code that you
          or your agent asked for just now.
        </p>
      </div>
      {problem}
      <button
        type="submit"
        disabled={busy}
        className="at-btn-primary px-3 py-1.5 font-semibold disabled:opacity-40"
      >
        Continue
      </button>
    </form>
  );
}

function Allow({
  code,
  access,
  me,
  onAllowed,
  onCancel,
}: {
  readonly code: string;
  readonly access: AccessToAllow;
  readonly me: Me;
  readonly onAllowed: () => void;
  readonly onCancel: () => void;
}) {
  const isController = access.kind === "controller";
  const [name, setName] = useState(isController ? "Controller" : "Agents");
  const [block, setBlock] = useState<readonly string[]>([]);
  const { busy, problem, run } = useTask();
  const field = useId();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          await post(`${ACCESS_REQUEST_PATH}/allow`, { code, name, block });
          onAllowed();
        });
      }}
    >
      <p>
        {isController ? (
          <>A controller wants to run the built-in agents</>
        ) : (
          <>
            The command line wants to act as <strong>{me.name}</strong>, for all
            agents on its machine that use it,
          </>
        )}{" "}
        in the workspace <code className="break-all">{access.workspace}</code>.
      </p>
      <div className="space-y-1.5">
        <label htmlFor={field} className="block font-semibold">
          Name of the key
        </label>
        <input
          id={field}
          required
          maxLength={80}
          className="at-input h-9 w-full px-2"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      {access.permissions.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 font-semibold">It may</legend>
          {access.permissions.map((permission) => (
            <label key={permission.name} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={!block.includes(permission.name)}
                onChange={(e) =>
                  setBlock(
                    e.target.checked
                      ? block.filter((n) => n !== permission.name)
                      : [...block, permission.name],
                  )
                }
              />
              <span>{permission.description}</span>
            </label>
          ))}
          <p className="at-text-support text-xs">
            It never gets admin rights, and cannot make keys.
          </p>
        </fieldset>
      )}
      {problem}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="at-btn-primary px-3 py-1.5 font-semibold disabled:opacity-40"
        >
          Allow
        </button>
        <button
          type="button"
          className="at-btn-secondary px-3 py-1.5"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
