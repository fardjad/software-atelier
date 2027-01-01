/**
 * Checks who sent a request and what they may do, before anything runs. Every way into the web app
 * goes through here: the routes, commands, listeners, the export, and WebSockets.
 */
import type { Context, MiddlewareHandler } from "hono";
import { type Caller, NoAnswerError } from "../../application/access/index.ts";
import {
  type CallerRights,
  InitiativeNotFoundError,
  type InitiativeRef,
} from "../../application/workspace/index.ts";
import {
  type ActorRef,
  canReach,
  confirmedCatalog,
  isLimitedToInitiatives,
  type Need,
  type PermissionCatalog,
} from "../../model/index.ts";
import { type Access, openAccess } from "../shared/access.ts";
import type { UseCases } from "../shared/atelier.ts";
import type { Machine } from "../shared/machine.ts";
import type { ExtensionHost } from "./extension-host.ts";
import { rolesOfInitiatives } from "./roles-of-initiatives.ts";
import { ssoExtensions } from "./sso-extensions.ts";

/**
 * A request without a key that works, or one that asks for more than its key allows. With 503,
 * nobody can say it now, so the same request can work later.
 */
export class RefusedError extends Error {
  override readonly name = "RefusedError";
  readonly status: 401 | 403 | 503;

  constructor(status: 401 | 403 | 503, message: string) {
    super(message);
    this.status = status;
  }
}

/** Where a key and what is saved about it are. */
export interface LoginPlace extends Pick<Machine, "configFolder" | "secrets"> {
  /** Whether you said that all keys may end because the signing key changed. */
  readonly acceptNewSigningKey?: boolean;
  /** How long an answer of an extension that signs people in counts. For tests. */
  readonly ssoLastsMs?: number;
}

const NOT_SIGNED_IN =
  "Atelier does not know who you are. Sign in to this web app first.";
const KEY_ENDED = "Your key does not work here any more. Sign in again.";

const describe = (need: Need): string => {
  if (need === "admin") return "Only an admin can do this, in a browser.";
  if (need === "person") return "Only a person can do this, in a browser.";
  if (need === "controller") return "Only the controller can do this.";
  return `You need the permission "${need}" for this. An admin can give it to you, or your key does not have it.`;
};

/** The key that a request brings, or null. */
export const keyIn = ({ headers }: Pick<Request, "headers">): string | null =>
  /^Bearer +(\S+)$/i.exec(headers.get("Authorization") ?? "")?.[1] ?? null;

export class Gate {
  readonly access: Access;
  readonly #registry: UseCases["loadPlaybooks"]["registry"];
  readonly #changes: UseCases["contentChanges"];

  private constructor(
    access: Access,
    { contentChanges, loadPlaybooks }: UseCases,
  ) {
    this.access = access;
    this.#changes = contentChanges;
    this.#registry = loadPlaybooks.registry;
  }

  static async open(
    useCases: UseCases,
    workspaceDir: string,
    login: LoginPlace,
    extensions: Pick<ExtensionHost, "loaded">,
  ): Promise<Gate> {
    const { registry } = useCases.loadPlaybooks;
    const access = await openAccess(
      {
        configFolder: login.configFolder,
        secrets: login.secrets,
        workspaceDir,
        permissions: () => registry.permissions(),
        roles: rolesOfInitiatives(useCases),
        ssoExtensions: ssoExtensions(useCases, extensions),
        ssoLastsMs: login.ssoLastsMs,
      },
      login.acceptNewSigningKey,
    );
    useCases.contentChanges.turnOnLogin(access.checkActors);
    return new Gate(access, useCases);
  }

  /** Who holds a key. Throws if it does not work here. */
  async enter(key: string | null, address?: string): Promise<Caller> {
    if (!key) throw new RefusedError(401, NOT_SIGNED_IN);
    const caller = await this.access.authorize
      .identify(key, address)
      .catch((err: unknown) => {
        if (err instanceof NoAnswerError) {
          throw new RefusedError(503, err.message);
        }
        throw err;
      });
    if (!caller) throw new RefusedError(401, KEY_ENDED);
    return caller;
  }

  /** Whether somebody has what is needed in an initiative, or outside of all of them. */
  allows(
    caller: Caller | null,
    need: Need,
    initiative?: Pick<InitiativeRef, "localName"> | null,
  ): boolean {
    return (
      caller !== null &&
      this.#reaches(caller, initiative) &&
      this.access.authorize.allows(caller, need, initiative?.localName)
    );
  }

  /** Like `allows`, but throws. An initiative that somebody may not see is not there for them. */
  check(
    caller: Caller | null,
    need: Need,
    initiative?: InitiativeRef | null,
  ): void {
    if (this.allows(caller, need, initiative)) return;
    if (caller && initiative && !this.#reaches(caller, initiative)) {
      throw new InitiativeNotFoundError(initiative.id);
    }
    throw new RefusedError(caller ? 403 : 401, describe(need));
  }

  /** Whoever named no initiative does not learn the name of the open one from the error. */
  checkOpen(caller: Caller, open: InitiativeRef | null): void {
    if (!open || this.#reaches(caller, open)) return;
    throw new RefusedError(
      403,
      "The open initiative is not one that you can use. Name one with `--initiative`.",
    );
  }

  /** Whoever can only work in some initiatives cannot make another one. */
  checkEverywhere(caller: Caller): void {
    if (this.reachesAll(caller)) return;
    throw new RefusedError(
      403,
      "You can only work in some initiatives, so you cannot create another one.",
    );
  }

  /** Who sent a request that got through. Throws on a public route, where nobody has to say so. */
  callerOf(c: Context): Caller {
    const { caller } = checkedOf(c);
    if (!caller) throw new RefusedError(401, NOT_SIGNED_IN);
    return caller;
  }

  /** The permissions and sets that count now. */
  catalogFor({ confirmed }: Caller): PermissionCatalog {
    return confirmedCatalog(this.#registry.permissions(), confirmed);
  }

  /** What somebody may do somewhere, so that the browser can leave out the rest. */
  permissionsOf(caller: Caller): readonly string[] {
    return this.catalogFor(caller)
      .permissions.map(({ name }) => name)
      .filter((name) => this.allows(caller, name));
  }

  /**
   * Everything that `fn` changes comes from this role. The web app does it for the role, so what
   * the role may do does not limit it.
   */
  forRole<T>(actor: ActorRef, fn: () => Promise<T>): Promise<T> {
    return this.#changes.asActor(actor, undefined, fn);
  }

  /** Everything that `fn` changes comes from this caller. */
  as<T>(
    caller: Caller,
    initiative: () => InitiativeRef | null | undefined,
    fn: () => Promise<T>,
    workingOn?: readonly string[],
  ): Promise<T> {
    const rights: CallerRights = {
      may: (need) => this.allows(caller, need, initiative()),
      mayIn: (localName, need) => this.allows(caller, need, { localName }),
      reaches: (localName) => this.#reaches(caller, { localName }),
      everywhere: this.reachesAll(caller),
    };
    return this.#changes.asActor(caller.actor, rights, fn, workingOn);
  }

  /** Whether all initiatives are there for somebody. */
  reachesAll(caller: Caller): boolean {
    return !isLimitedToInitiatives(caller.asker);
  }

  /** Lets `fn` save these collections, also for somebody without `write`. */
  withSaves<T>(saves: readonly string[], fn: () => Promise<T>): Promise<T> {
    return this.#changes.withSaves(saves, fn);
  }

  /** The same as `as` for a command. */
  asCommand<T>(
    caller: Caller,
    initiative: InitiativeRef | null,
    fn: () => Promise<T>,
    said: {
      /** The tasks that it works on. */
      readonly workingOn?: readonly string[] | undefined;
      /** The name that it gave with `--agent`, which nobody checks. */
      readonly agent?: string | undefined;
    } = {},
  ): Promise<T> {
    const named = said.agent
      ? { ...caller, actor: { ...caller.actor, says: said.agent } }
      : caller;
    return this.as(named, () => initiative, fn, said.workingOn);
  }

  /** The controller belongs to one initiative already, and has no lists. */
  #reaches(
    { asker }: Caller,
    initiative: Pick<InitiativeRef, "localName"> | null | undefined,
  ): boolean {
    return (
      asker.kind === "controller" || canReach(asker, initiative?.localName)
    );
  }
}

export const refusal = ({ status, message }: RefusedError): Response =>
  Response.json(
    { error: message },
    {
      status,
      headers: status === 401 ? { "WWW-Authenticate": "Bearer" } : {},
    },
  );

interface Checked {
  readonly gate: Gate;
  /** Null on a public route. */
  readonly caller: Caller | null;
  readonly initiative?: InitiativeRef;
}

/** What is known about a request while its handlers run. No header or body can change it. */
const requests = new WeakMap<Context, Checked>();

const checkedOf = (c: Context): Checked => {
  const checked = requests.get(c);
  // It never got to the gate, so it must not go on.
  if (!checked) throw new RefusedError(401, NOT_SIGNED_IN);
  return checked;
};

/** Finds out who sent a request. This has to be the first thing that sees it. */
export const checkKey =
  (gate: Gate, neededBy: (c: Context) => Need): MiddlewareHandler =>
  async (c, next) => {
    const isPublic = neededBy(c) === "public";
    const caller = isPublic
      ? null
      : await gate.enter(keyIn(c.req.raw), new URL(c.req.url).origin);
    requests.set(c, { gate, caller });
    await (caller
      ? gate.as(caller, () => requests.get(c)?.initiative, next)
      : next());
  };

/** Says which initiative a request is about, and checks what it needs there. */
export function enterInitiative(
  c: Context,
  initiative: InitiativeRef,
  need: Need,
): InitiativeRef {
  requests.set(c, { ...checkedOf(c), initiative });
  checkRequest(c, need);
  return initiative;
}

/** Throws if whoever sent this request does not have what is needed. */
export function checkRequest(c: Context, need: Need): void {
  if (need === "public") return;
  const { gate, caller, initiative } = checkedOf(c);
  gate.check(caller, need, initiative);
}

/** Lets the rest of a route save these collections as part of its own work. */
export const runWithSaves = (
  c: Context,
  saves: readonly string[],
  fn: () => Promise<void>,
): Promise<void> => checkedOf(c).gate.withSaves(saves, fn);

/** Throws if whoever sent this request can only work in some initiatives. */
export function checkEverywhere(c: Context): void {
  const { gate } = checkedOf(c);
  gate.checkEverywhere(gate.callerOf(c));
}
