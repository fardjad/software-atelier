/** `atelier serve`: runs the web app until it is stopped, and gives you the link that signs you in. */
import type { InMemoryEventBus } from "../adapters/events/in-memory-event-bus.ts";
import { activateIfAlone } from "../adapters/handoff/cutover.ts";
import {
  type OpenedLink,
  openLinkInBrowser,
} from "../adapters/open-browser.ts";
import { isInTerminal } from "../adapters/secret-store.ts";
import { accountPlace } from "../shared/access.ts";
import type { UseCases } from "../shared/atelier.ts";
import { extensionApprovals } from "../shared/extension-approvals.ts";
import type { Machine } from "../shared/machine.ts";
import type { Values } from "../shared/options.ts";
import { DEFAULT_WEB_APP_PORT } from "../shared/web-app.ts";
import type { startWebApp } from "../web-server/server.ts";
import type { SignInLinks } from "../web-server/sign-in-links.ts";

const LINK_CHECK_MS = 5000;

export async function serve(options: {
  readonly useCases: UseCases;
  readonly events: InMemoryEventBus;
  readonly workspaceDir: string;
  readonly values: Values;
  readonly machine?: Machine;
}): Promise<void> {
  const { useCases, events, workspaceDir, values, machine } = options;
  const login = loginFor(values, machine);
  const place = await placeFor(values);

  // They come first, because an initiative can use the Playbook of one.
  const { ExtensionHost } = await import("../web-server/extension-host.ts");
  const extensionHost = new ExtensionHost({
    workspaceDir,
    useCases,
    approvals: extensionApprovals(workspaceDir, login.configFolder),
  });
  await extensionHost.load();
  await useCases.checkVersions.checkVersions();

  const selfDev = Boolean(values["self-dev"]);
  // A web app that reloads itself starts while programs from before the change still run.
  if (!selfDev && !process.execArgv.includes("--watch")) {
    const hint = await activateIfAlone(workspaceDir);
    if (hint) console.log(`[atelier] ${hint}`);
  }
  const { startWebApp: start } = await import("../web-server/server.ts");
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const { promise: stopped, resolve: stop } = Promise.withResolvers<void>();
  const onSignal = () => stop();
  for (const signal of signals) process.on(signal, onSignal);
  try {
    let onNewSigningKey = () => {};
    const { server, close, closed, signInLinks } = await start({
      useCases,
      events,
      workspaceDir,
      ...place,
      selfDev,
      extensionHost,
      login,
      onNewSigningKey: () => onNewSigningKey(),
    });
    let forget = async () => {};
    try {
      for (const { name, approval } of extensionHost.waiting) {
        console.log(
          `[atelier] The extension "${name}" ${approval === "new" ? "is new" : "changed"}. Open the web app to look at it and allow it.`,
        );
      }
      console.log(
        `Atelier running at http://localhost:${server.port} (workspace: ${workspaceDir}${selfDev ? ", self-dev" : ""})`,
      );
      for (const line of aboutPlace(place, server.port ?? 0)) console.log(line);
      const give = async (always: boolean) => {
        await forget();
        forget = await giveLink(signInLinks, {
          always,
          inTerminal: isInTerminal(),
          say: console.log,
          ...(machine?.browser ? { browser: machine.browser } : {}),
        });
      };
      await give(values["bootstrap-token"]);
      onNewSigningKey = () => {
        console.log(
          "[atelier] There is a new signing key, so everybody is signed out.",
        );
        give(true).catch((err) => console.error("[atelier]", err));
      };
      const problem = await Promise.race([stopped, closed]);
      if (problem) throw problem;
    } finally {
      await forget();
      await close();
    }
  } finally {
    for (const signal of signals) process.off(signal, onSignal);
  }
}

type Place = Pick<
  Parameters<typeof startWebApp>[0],
  "port" | "publicAddress" | "listenAddress"
>;

/** Where the web app listens, and at which address other machines reach it. */
async function placeFor(values: Values): Promise<Place> {
  const { listenAddressIn, publicAddressIn } = await import(
    "../web-server/own-addresses.ts"
  );
  const port = values.port === undefined ? undefined : Number(values.port);
  const publicText = values["public-address"];
  const publicAddress =
    publicText === undefined ? undefined : publicAddressIn(publicText);
  const listenText = values["listen-address"];
  const listenAddress =
    listenText === undefined
      ? undefined
      : listenAddressIn(listenText, publicAddress);
  return {
    // A proxy knows one port, so another one that is free does not help.
    ...(port === undefined && publicAddress === undefined
      ? {}
      : { port: port ?? DEFAULT_WEB_APP_PORT }),
    ...(publicAddress ? { publicAddress } : {}),
    ...(listenAddress ? { listenAddress } : {}),
  };
}

const aboutPlace = (
  { publicAddress, listenAddress }: Place,
  port: number,
): readonly string[] => [
  ...(publicAddress
    ? [`Other machines reach it at ${publicAddress}, through your proxy.`]
    : []),
  ...(listenAddress
    ? [
        `[atelier] It also listens on ${listenAddress}, port ${port}. Connections from the proxy to there are not encrypted, so let only the proxy reach it.`,
      ]
    : []),
];

function loginFor(values: Values, machine: Machine | undefined) {
  const acceptNewSigningKey = values["new-signing-key"];
  if (acceptNewSigningKey && !isInTerminal()) {
    throw new Error(
      "A new signing key ends all keys in every workspace, so only you can say this. Run the command in a terminal.",
    );
  }
  return { ...accountPlace(machine), acceptNewSigningKey };
}

/**
 * Prints the link in a terminal. Without one, somebody else can read the output, such as the agent
 * that started this, so the link opens in your browser. Returns what deletes it from this machine.
 */
export async function giveLink(
  links: SignInLinks,
  options: {
    /** Also if your browser is signed in. */
    readonly always: boolean;
    readonly inTerminal: boolean;
    readonly say: (text: string) => void;
    readonly browser?: NonNullable<Machine["browser"]>;
  },
): Promise<() => Promise<void>> {
  const { always, inTerminal, say, browser } = options;
  const link = always ? await links.make() : await links.first();
  if (!link) return async () => {};
  if (inTerminal) {
    say(
      `\nSign in with this link. It works once, in the next 10 minutes:\n\n  ${link}\n`,
    );
    return async () => {};
  }
  const opened = await openLinkInBrowser(link, browser).catch(() => null);
  if (!opened) {
    say(
      "[atelier] You have to sign in, and Atelier could not open a browser. Run this command in a terminal to get a link.",
    );
    return async () => {};
  }
  say("[atelier] Your browser opened to sign you in.");
  return forgetWhenUsed(opened, () => links.works(link));
}

/** Deletes the file with the link once nobody can sign in with it any more. */
function forgetWhenUsed(
  { forget }: OpenedLink,
  works: () => Promise<boolean>,
): () => Promise<void> {
  const timer = setInterval(() => {
    void works().then(async (isGood) => {
      if (isGood) return;
      clearInterval(timer);
      await forget();
    });
  }, LINK_CHECK_MS);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await forget();
  };
}
