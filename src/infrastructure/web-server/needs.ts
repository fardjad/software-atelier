/**
 * What somebody needs for each route, command, and message. A route has it next to its handler, as
 * in `router.post("/builds", needs("send-work"), handler)`, and this file has all the others.
 */
import type { Context, Hono, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { findTargetHandler } from "hono/utils/handler";
import type {
  CONTRIBUTOR_COMMANDS,
  CORE_COMMANDS,
} from "../../application/extending/index.ts";
import { type Need, SEE_OUTPUT, SEND_WORK } from "../../model/index.ts";
import type { AgentAction, ConsoleMessage } from "../protocol/agents.ts";
import { checkRequest, runWithSaves } from "./gate.ts";

const NEED = Symbol("need");
type Marked = { readonly [NEED]?: Need };

export interface NeedOptions {
  /**
   * The collections that the route writes as part of its own work, and `phases` for the enabled
   * phases of the initiative. Then it can save them also for somebody without `write`.
   */
  readonly saves?: readonly string[];
}

/** Lets a request through to the handlers after it only if its key has what is needed. */
export function needs(
  need: Need,
  { saves = [] }: NeedOptions = {},
): MiddlewareHandler {
  const check: MiddlewareHandler = async (c, next) => {
    checkRequest(c, need);
    await runWithSaves(c, saves, next);
  };
  return Object.assign(check, { [NEED]: need } satisfies Marked);
}

type Route = Hono["routes"][number];

/** What a route declares. The handlers after it in the same route declare nothing. */
export const declaredNeed = ({
  handler,
}: Pick<Route, "handler">): Need | undefined =>
  (findTargetHandler(handler) as Marked)[NEED];

const READING: readonly string[] = ["GET", "HEAD"];
const defaultNeed = (method: string): Need =>
  READING.includes(method) ? "read" : SEND_WORK;

const isMiddleware = ({ method }: Route) => method === "ALL";
const sameRoute = (a: Route | undefined, b: Route) =>
  a?.method === b.method && a.path === b.path;

/** Gives every route that declares nothing what it needs then: `read` to read, or `send-work`. */
export function addDefaultNeeds(router: Hono): void {
  const { routes } = router;
  for (let i = 0; i < routes.length; i++) {
    const route = routes[i];
    if (!route || isMiddleware(route) || sameRoute(routes[i - 1], route)) {
      continue;
    }
    if (declaredNeed(route) !== undefined) continue;
    routes.splice(i, 0, {
      ...route,
      handler: needs(defaultNeed(route.method)),
    });
  }
}

/**
 * What the request needs, before anything of its route has run. The pages of the server are the
 * only thing without a declared need that is there for everybody.
 */
export function neededBy(c: Context): Need {
  const routes = matchedRoutes(c);
  const declared = routes.map(declaredNeed).find((need) => need !== undefined);
  if (declared !== undefined) return declared;
  const isPage =
    !c.req.path.startsWith("/api/") && routes.every((r) => isMiddleware(r));
  return isPage ? "public" : defaultNeed(c.req.method);
}

type NameOf<
  Commands extends Readonly<Record<string, readonly string[]>>,
  Command extends keyof Commands & string = keyof Commands & string,
> = {
  [C in Command]: Commands[C] extends readonly []
    ? C
    : `${C} ${Commands[C][number]}`;
}[Command];

/** These run in a program of their own. */
type RunsAlone =
  "serve" | "controller" | "recovery activate" | `auth ${string}`;
type CoreCommandName = Exclude<NameOf<typeof CORE_COMMANDS>, RunsAlone>;

/** `operation run` needs what the operation declares. */
export const CORE_COMMAND_NEEDS: Readonly<
  Record<Exclude<CoreCommandName, "operation run">, Need>
> = {
  init: "write",
  listen: "take-work",
  finish: "take-work",
  outline: "read",
  search: "read",
  validate: "read",
  drift: "read",
  reconcile: "write",
  export: "read",
  "initiative list": "read",
  "initiative get": "read",
  "initiative create": "write",
  "initiative open": "read",
  "initiative update": "write",
  "page list": "read",
  "page get": "read",
  "page upsert": "write",
  "page patch": "write",
  "page delete": "write",
  "page archive": "write",
  "page unarchive": "write",
  "iteration unarchive": "write",
  "page scaffold": "write",
  "artifact get": "read",
  "iteration list": "read",
  "signal finish": "take-work",
  "signal renew": "take-work",
  "signal release": "take-work",
  "result list": "take-work",
  "result get": "take-work",
  "role list": "read",
  "role tools": "read",
  "role set-tools": "write",
  "agent list": "read",
  "playbook list": "read",
  "operation list": "read",
  "operation describe": "read",
};

export const CONTRIBUTOR_COMMAND_NEEDS: Readonly<
  Record<NameOf<typeof CONTRIBUTOR_COMMANDS>, Need>
> = {
  "record list": "read",
  "record get": "read",
  "record upsert": "write",
  "record delete": "write",
  "template list": "read",
  "phase list": "read",
};

const lookUp = (
  table: Readonly<Record<string, Need>>,
  name: string,
): Need | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);

/** What a command of Core needs. One that the server does not run is for nobody else to ask. */
export const needOfCommand = (name: string): Need =>
  lookUp(CORE_COMMAND_NEEDS, name) ?? "admin";

/** What a command that every Playbook and extension has needs, such as `record get`. */
export const needOfContributorCommand = (name: string): Need | undefined =>
  lookUp(CONTRIBUTOR_COMMAND_NEEDS, name);

/** Whoever can only work in some initiatives cannot make another one. */
export const MAKES_INITIATIVE: ReadonlySet<string> = new Set([
  "init",
  "initiative create",
]);

/** What the browser can ask the agents of an initiative to do. */
export const AGENT_ACTION_NEEDS: Readonly<Record<AgentAction["type"], Need>> = {
  interrupt: SEND_WORK,
  start: SEND_WORK,
  "shut-down": SEND_WORK,
  reload: SEND_WORK,
  restart: SEND_WORK,
  "raise-limit": "admin",
  "allow-today": "admin",
  mcp: "admin",
  "save-model-access": "admin",
  "check-model-access": "admin",
  "use-shared-access": "admin",
  "trust-project": "admin",
};

/** Who types in a console controls an agent that can run commands on this machine. */
export const CONSOLE_NEEDS: Readonly<Record<ConsoleMessage["type"], Need>> = {
  input: "admin",
  size: SEE_OUTPUT,
};

/** What somebody needs to open each connection. A controller needs nothing more for its calls. */
export const SOCKET_NEEDS = {
  events: "read",
  state: "read",
  console: SEE_OUTPUT,
  controller: "controller",
} as const satisfies Readonly<Record<string, Need>>;

export const RUN_HISTORY_NEED: Need = SEE_OUTPUT;
