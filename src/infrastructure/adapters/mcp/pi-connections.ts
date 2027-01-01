/**
 * Only the controller loads this, and late. It uses the MCP client of Pi, and must not load the SDK
 * that runs the agents, so it takes only types from that.
 *
 * Finds the MCP servers of an initiative, checks them, and holds their logins for all agents. The
 * logins are kept in the password store of the system. An instance only gets the current token of
 * a server, and never what is needed to renew it.
 */
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  McpAuthRequiredError,
  McpClient,
  type McpHttpServerConfig,
  McpInitializeRejectedError,
  type McpTransport,
  STATELESS_PROTOCOL_VERSION,
  StdioTransport,
  StreamableHttpTransport,
} from "@earendil-works/pi-mcp";
import {
  completeMcpSignIn,
  createMcpAuthProvider,
  listenForLoopbackSignIn,
  type McpAuthProvider,
  McpOAuthAuthorizationRequiredError,
  type McpOAuthServerStore,
  type McpOAuthSettings,
  type McpOAuthState,
  type OAuthChallenge,
  startMcpSignIn,
  waitForLoopbackSignIn,
} from "@earendil-works/pi-mcp/oauth";
import type { McpServer } from "../../protocol/agents.ts";
import { getErrorMessage } from "../../shared/errors.ts";
import { readServers } from "../../shared/mcp-servers.ts";
import { withoutKeyVariables } from "../../shared/model-variables.ts";
import type { Disk } from "../persistence/disk.ts";
import type { SecretStore } from "../secret-store.ts";
import { readConfigValue } from "./config-value.ts";
import type { McpConnections, McpEvents } from "./connections.ts";

const CLIENT_NAME = "Atelier";
/** The first start of a server can have to download it. */
const CONNECT_MS = 60_000;
const REQUEST_MS = 30_000;
/** How long the page for signing in may stay open. */
const SIGN_IN_MS = 10 * 60_000;
const MAX_PROBLEM = 300;

type Entry = ReturnType<typeof readServers>["servers"][number];
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface Login {
  readonly url: string;
  readonly store: McpOAuthServerStore;
  readonly provider: McpAuthProvider;
  readonly settings: () => McpOAuthSettings;
  readonly isSignedIn: () => Promise<boolean>;
  readonly forget: () => Promise<void>;
  challenge?: OAuthChallenge;
}

interface Server {
  readonly entry: Entry;
  readonly login: Login | undefined;
  readonly seen: Mutable<McpServer>;
  /** Only the last check counts. */
  checks: number;
  signingIn?: AbortController;
}

/** The address without what could be secret in it. */
const addressOf = ({ config }: Entry): string => {
  if ("url" in config) {
    try {
      const { origin, pathname } = new URL(config.url);
      return `${origin}${pathname}`;
    } catch {
      return "";
    }
  }
  return [config.command, ...(config.args ?? [])]
    .join(" ")
    .replace(/((?:key|token|secret|password)[=\s]+)\S+/gi, "$1…");
};

const expandHome = (path: string) =>
  path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;

const isWebPage = (address: string) =>
  ["https:", "http:"].includes(new URL(address).protocol);

export function createMcpConnections(
  options: {
    readonly cwd: string;
    /** The folder where the user keeps servers for Pi. */
    readonly piDir: string;
    /** Where those folders are, if not on the disk of this machine. */
    readonly disk?: Disk | undefined;
    /** Only has what belongs to this initiative. */
    readonly store: SecretStore;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly log: (text: string) => void;
  } & McpEvents,
): McpConnections {
  const { cwd, piDir, disk, store, onChange, onLogin, log } = options;
  const env = withoutKeyVariables(options.env ?? process.env);
  const servers = new Map<string, Server>();
  /** They outlive the list of servers, because that is read again on each reload. */
  const logins = new Map<string, Login>();
  let problems: readonly string[] = [];
  let hasStore = true;
  let stopped = false;

  const find = (name: string): Server => {
    const server = servers.get(name);
    if (!server) throw new Error(`There is no MCP server "${name}" any more`);
    return server;
  };

  // --- Logins ---

  const withStore = async <T>(use: () => Promise<T>): Promise<T | null> => {
    try {
      return await use();
    } catch {
      if (hasStore) {
        log(
          "The password store of this system does not work. Logins to MCP servers last until the controller stops.",
        );
      }
      hasStore = false;
      return null;
    }
  };

  const createLogin = (name: string, config: McpHttpServerConfig): Login => {
    const { url, oauth } = config;
    const id = createHash("sha256").update(`${name}|${url}`).digest("hex");
    const secret = `mcp/${id.slice(0, 16)}`;
    let state: McpOAuthState | undefined;
    const loaded = withStore(() => store.get(secret)).then((text) => {
      if (text) state = JSON.parse(text);
    });
    loaded.catch(() => log(`The saved login for ${name} is not readable.`));
    const save = async (next: McpOAuthState | undefined) => {
      state = next;
      if (!next?.tokens && !next?.clientInformation) {
        await withStore(() => store.delete(secret));
        return;
      }
      // The rest is only needed while signing in, and some stores have little room.
      const { discovery, codeVerifier, oauthState, ...kept } = next;
      await withStore(() => store.set(secret, JSON.stringify(kept)));
    };
    let last: Promise<unknown> = Promise.resolve();
    const serverStore: McpOAuthServerStore = {
      load: async () => {
        await loaded.catch(() => {});
        return state;
      },
      save,
      withRefreshLock: (use) => {
        const next = last.then(use, use);
        last = next.catch(() => {});
        return next;
      },
    };
    const settings = (): McpOAuthSettings => {
      if (!oauth) return {};
      const { clientSecret, authServerMetadataUrl, ...rest } = oauth;
      return {
        ...(rest as McpOAuthSettings),
        ...(clientSecret
          ? {
              clientSecret: readConfigValue(
                clientSecret,
                "The client secret",
                env,
              ),
            }
          : {}),
        ...(authServerMetadataUrl
          ? { authServerMetadataUrl: new URL(authServerMetadataUrl) }
          : {}),
      };
    };
    const login: Login = {
      url,
      store: serverStore,
      settings,
      provider: createMcpAuthProvider({
        serverUrl: url,
        store: serverStore,
        settings,
        clientName: CLIENT_NAME,
        onChallenge: (challenge) => {
          login.challenge = challenge;
        },
      }),
      isSignedIn: async () =>
        Boolean((await serverStore.load())?.tokens?.access_token),
      forget: () => save(undefined),
    };
    return login;
  };

  const loginOf = ({ name, config }: Entry): Login | undefined => {
    if (!("url" in config) || config.auth) return undefined;
    const hasOwn = Object.keys(config.headers ?? {}).some(
      (header) => header.toLowerCase() === "authorization",
    );
    if (hasOwn) return undefined;
    const key = JSON.stringify([name, config.url, config.oauth]);
    const login = logins.get(key) ?? createLogin(name, config);
    logins.set(key, login);
    return login;
  };

  // --- Checks ---

  const transportOf = ({ entry, login }: Server): McpTransport => {
    const { config, name } = entry;
    const read = (values: Readonly<Record<string, string>> | undefined) =>
      Object.fromEntries(
        Object.entries(values ?? {}).map(([key, value]) => [
          key,
          readConfigValue(value, `"${key}" of ${name}`, env),
        ]),
      );
    if ("url" in config) {
      if (config.auth) {
        throw new Error("It needs a login of Pi, which agents do not get");
      }
      return new StreamableHttpTransport({
        url: config.url,
        headers: read(config.headers),
        ...(login ? { authProvider: login.provider } : {}),
      });
    }
    return new StdioTransport({
      command: expandHome(config.command),
      args: (config.args ?? []).map(expandHome),
      cwd: resolve(cwd, expandHome(config.cwd ?? ".")),
      env: { ...(env as Record<string, string>), ...read(config.env) },
      inheritEnv: false,
      stderr: "pipe",
    });
  };

  const listTools = async (
    server: Server,
    protocol = server.entry.config.protocol,
  ): Promise<readonly string[]> => {
    const client = new McpClient({
      name: "atelier",
      version: "1",
      requestTimeoutMs: REQUEST_MS,
      connectTimeoutMs: CONNECT_MS,
      ...(protocol ? { protocol } : {}),
    });
    try {
      await client.connect(transportOf(server));
      const tools = client.serverCapabilities?.tools
        ? await client.listTools()
        : [];
      return tools.map((t) => t.name);
    } catch (error) {
      if (error instanceof McpInitializeRejectedError && !protocol) {
        return await listTools(server, STATELESS_PROTOCOL_VERSION);
      }
      throw error;
    } finally {
      await client.close().catch(() => {});
    }
  };

  const check = async (server: Server): Promise<void> => {
    const { seen, login } = server;
    const run = ++server.checks;
    seen.status = "connecting";
    delete seen.problem;
    onChange();
    let next: Pick<McpServer, "status" | "problem" | "tools">;
    try {
      next = { status: "connected", tools: await listTools(server) };
    } catch (error) {
      const needsLogin =
        error instanceof McpOAuthAuthorizationRequiredError ||
        (login !== undefined && error instanceof McpAuthRequiredError);
      next = needsLogin
        ? { status: "signed-out", tools: seen.tools }
        : {
            status: "failed",
            tools: seen.tools,
            problem: getErrorMessage(error).slice(0, MAX_PROBLEM),
          };
    }
    if (run !== server.checks || stopped) return;
    const signedIn = (await login?.isSignedIn()) ?? false;
    Object.assign(seen, next, {
      login: next.status === "signed-out" || signedIn,
    });
    onChange();
  };

  // --- Signing in ---

  const signIn = async (server: Server): Promise<void> => {
    const { login, seen, entry } = server;
    if (!login) throw new Error(`${entry.name} has no login`);
    server.signingIn?.abort();
    const abort = new AbortController();
    server.signingIn = abort;
    const timer = setTimeout(() => abort.abort(), SIGN_IN_MS);
    delete seen.problem;
    let problem: string | undefined;
    let done = false;
    try {
      const client = {
        serverUrl: login.url,
        store: login.store,
        settings: login.settings(),
        clientName: CLIENT_NAME,
      };
      const { callback, redirectUrl } = await listenForLoopbackSignIn({
        ...client,
        renderPage: ({ ok }) =>
          ok
            ? "Signed in. You can close this page."
            : "This did not work. Atelier shows why.",
      });
      try {
        const signIn = {
          ...client,
          redirectUrl,
          signal: abort.signal,
          ...(login.challenge ? { challenge: login.challenge } : {}),
        };
        const authorization = await startMcpSignIn(signIn);
        if (authorization.kind === "redirect") {
          const page = authorization.authorizationUrl;
          if (!isWebPage(page)) {
            throw new Error("Its page for signing in is not a web page");
          }
          seen.signInPage = page;
          onChange();
          const response = await waitForLoopbackSignIn({
            callback,
            authorization,
            signal: abort.signal,
          });
          await completeMcpSignIn({ ...signIn, authorization, response });
        }
        done = true;
      } finally {
        await callback.close();
      }
    } catch (error) {
      if (!abort.signal.aborted) problem = getErrorMessage(error);
    } finally {
      clearTimeout(timer);
    }
    // Somebody started again, or the server is not there any more.
    if (server.signingIn !== abort) return;
    delete server.signingIn;
    delete seen.signInPage;
    if (problem) seen.problem = problem.slice(0, MAX_PROBLEM);
    onChange();
    if (!done) return;
    onLogin(entry.name);
    await check(server);
  };

  const loginFor = (name: string, url: string): Login => {
    const { login } = find(name);
    // Something else with this name must not get the login.
    if (!login || login.url !== url) throw new Error(`${name} has no login`);
    return login;
  };

  return {
    open: async (trusted) => {
      const { servers: found, errors } = readServers(piDir, cwd, trusted, disk);
      problems = errors;
      const before = new Map(servers);
      servers.clear();
      for (const entry of found) {
        if (entry.config.enabled === false) continue;
        const old = before.get(entry.name);
        const isSame =
          old && JSON.stringify(old.entry) === JSON.stringify(entry);
        servers.set(
          entry.name,
          isSame
            ? old
            : {
                entry,
                login: loginOf(entry),
                checks: 0,
                seen: {
                  name: entry.name,
                  address: addressOf(entry),
                  status: "connecting",
                  login: false,
                  tools: [],
                },
              },
        );
      }
      for (const old of before.values()) {
        if (servers.get(old.entry.name) !== old) old.signingIn?.abort();
      }
      onChange();
      await Promise.all([...servers.values()].map(check));
    },
    problems: () => problems,
    state: () => [...servers.values()].map(({ seen }) => ({ ...seen })),
    signIn: (name) => signIn(find(name)),
    signOut: async (name) => {
      const server = find(name);
      server.signingIn?.abort();
      await server.login?.forget();
      onLogin(name);
      await check(server);
    },
    check: (name) => check(find(name)),
    token: async (name, url) => {
      const { provider } = loginFor(name, url);
      return (await provider.token()) ?? null;
    },
    refuse: async (name, url, token) => {
      const { provider } = loginFor(name, url);
      try {
        await provider.onUnauthorized?.({
          token,
          serverUrl: new URL(url),
          response: new Response(null, { status: 401 }),
          fetch,
        });
      } catch (error) {
        if (!(error instanceof McpOAuthAuthorizationRequiredError)) throw error;
        await check(find(name));
      }
    },
    stop: () => {
      stopped = true;
      for (const server of servers.values()) server.signingIn?.abort();
    },
  };
}
