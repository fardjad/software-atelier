/**
 * The key of this browser, and what it may do. The key is in `localStorage` and not in a cookie,
 * because a browser sends a cookie to every program on this machine, whatever its port.
 */
import { useSyncExternalStore } from "react";
import { keepSame } from "../../protocol/changes.ts";
import { keyMessage } from "../../protocol/hub-codes.ts";
import { KEY_PATH } from "../../protocol/keys.ts";
import {
  type LinkInfo,
  ME_PATH,
  type Me,
  SIGN_IN_PATH,
  type SignedIn,
} from "../../protocol/sign-in.ts";
import {
  SSO_PATH,
  SSO_PROBLEM_HASH,
  SSO_PROBLEMS,
  type SsoAnswerView,
  type SsoProblemView,
  type SsoView,
} from "../../protocol/sso.ts";

/** Two workspaces can use the same address after each other, so each one has its own key. */
const storageKey = () => `atelier-key:${document.body.dataset.signIn}`;

/** An exported website never does. */
export const asksWhoYouAre = (): boolean =>
  document.body?.dataset?.signIn !== undefined;

export function getKey(): string | null {
  if (!asksWhoYouAre()) return null;
  try {
    return window.localStorage.getItem(storageKey());
  } catch {
    return null;
  }
}

/** The code of a link, also if somebody pasted only the code. */
export const codeIn = (link: string): string | null =>
  /(?:^|#token=)([\w-]{16,})$/.exec(link.trim())?.[1] ?? null;

type Session =
  /** `me` is null in an exported website. */
  | { readonly kind: "open"; readonly me: Me | null }
  | {
      readonly kind: "closed";
      /** Set if this browser was signed in before. */
      readonly why?: string;
      /** Nobody could say whether its key works. */
      readonly canRetry?: boolean;
    };

let session: Session = { kind: "closed" };
const listeners = new Set<() => void>();
const change = (next: Session) => {
  session = next;
  for (const listener of listeners) listener();
};

export const useSession = (): Session =>
  useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => session,
  );

export const isSignedIn = (): boolean => session.kind === "open";

/** Who is here. Null in an exported website. */
export const useMe = (): Me | null => {
  const now = useSession();
  return now.kind === "open" ? now.me : null;
};

/** The same outside of a component. */
export const meNow = (): Me | null =>
  session.kind === "open" ? session.me : null;

/** Whether the person here is an admin. Nobody is one in an exported website. */
export const useIsAdmin = (): boolean => {
  const now = useSession();
  return now.kind === "open" && now.me?.isAdmin === true;
};

/** The key ended, so this page can show and save nothing more. */
export function signedOut(): void {
  if (session.kind === "closed") return;
  change({
    kind: "closed",
    why: "Your key does not work any more. It can have ended, or somebody took it away.",
  });
}

const isOurs = (url: URL) =>
  url.origin === window.location.origin &&
  (url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/assets/extensions."));

const PLAIN = Symbol.for("atelier.plain-fetch");

/**
 * Adds the key to every call to this server, so that the code of Playbooks and extensions does
 * not have to know about it. No other address gets it.
 */
function addKeyToFetch(): void {
  // A version of this code that was here before has added its own. Its key may not work any more.
  const plain: typeof fetch =
    Reflect.get(window.fetch, PLAIN) ?? window.fetch.bind(window);
  const withKey = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const call = new Request(input, init);
    const key = getKey();
    if (!isOurs(new URL(call.url)) || call.headers.has("Authorization")) {
      return plain(call);
    }
    if (key) call.headers.set("Authorization", `Bearer ${key}`);
    const answer = await plain(call);
    if (answer.status === 401) signedOut();
    return answer;
  };
  window.fetch = Object.assign(withKey, plain, { [PLAIN]: plain });
}

/** A connection to this server. A browser cannot send a header with it, so the key goes first. */
export function connect(url: string | URL): WebSocket {
  const socket = new WebSocket(url);
  if (asksWhoYouAre()) {
    socket.addEventListener("open", () =>
      socket.send(keyMessage(getKey() ?? "")),
    );
  }
  return socket;
}

/** Finds out who is here. It runs before anything else on the page. */
export async function openSession(): Promise<void> {
  if (!asksWhoYouAre()) {
    change({ kind: "open", me: null });
    return;
  }
  addKeyToFetch();
  // Another tab signed in or out, or somebody pasted a link here.
  window.addEventListener("storage", ({ key }) => {
    if (key === storageKey()) window.location.reload();
  });
  window.addEventListener("hashchange", () => {
    if (codeInAddress()) window.location.reload();
  });
  if (!getKey()) return change({ kind: "closed" });
  try {
    await refreshSession();
  } catch (err) {
    // The key can still be good, so it stays for the next try.
    const why = err instanceof Error ? err.message : String(err);
    change({ kind: "closed", why, canRetry: true });
  }
}

/** What somebody may do can change at any time. */
export async function refreshSession(): Promise<void> {
  if (!asksWhoYouAre()) return;
  const answer = await fetch(ME_PATH, { cache: "no-store" });
  if (answer.ok) {
    const me = keepSame(meNow(), (await answer.json()) as Me);
    if (session.kind !== "open" || session.me !== me) {
      change({ kind: "open", me });
    }
  } else if (answer.status === 401) {
    change({ kind: "open", me: null });
    signedOut();
  } else {
    throw new Error(await problemOf(answer));
  }
}

export const codeInAddress = (): string | null =>
  window.location.hash.startsWith("#token=")
    ? codeIn(window.location.hash)
    : null;

/** Which extension signs people in here, or null. */
export const ssoOfPage = async (): Promise<SsoView | null> =>
  (await send<SsoAnswerView>("GET", SSO_PATH)).sso;

/** Why signing in with the extension did not work, if the browser just came back from it. */
export const ssoProblemInAddress = (): SsoProblemView | null =>
  SSO_PROBLEMS.find(
    (problem) => window.location.hash === `${SSO_PROBLEM_HASH}${problem}`,
  ) ?? null;

export const previewLink = (code: string): Promise<LinkInfo> =>
  post<LinkInfo>(`${SIGN_IN_PATH}/preview`, { code });

/** Uses up the link, and starts the page again with the key that it gives. */
export async function signIn(code: string, name?: string): Promise<void> {
  const { key } = await post<SignedIn>(SIGN_IN_PATH, {
    code,
    ...(name ? { name } : {}),
  });
  try {
    window.localStorage.setItem(storageKey(), key);
  } catch {
    throw new Error(
      "Your browser does not let Atelier save your key. Allow storage for this address, and ask for a new link.",
    );
  }
  const { pathname, search } = window.location;
  window.history.replaceState(null, "", `${pathname}${search}`);
  window.location.reload();
}

export const post = <T>(url: string, body: object): Promise<T> =>
  send<T>("POST", url, body);

export async function send<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: object,
): Promise<T> {
  const answer = await fetch(url, {
    method,
    cache: "no-store",
    ...(body
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!answer.ok) throw new Error(await problemOf(answer));
  return (await answer.json()) as T;
}

/** Ends the key of this browser, and shows how to sign in again. */
export async function signOut(): Promise<void> {
  await send("DELETE", KEY_PATH);
  window.localStorage.removeItem(storageKey());
  window.location.assign("/");
}

/** What the server says about a problem. */
async function problemOf(answer: Response): Promise<string> {
  const { error } = (await answer.json().catch(() => ({}))) as {
    readonly error?: string;
  };
  return error ?? `The server answered with ${answer.status}.`;
}
