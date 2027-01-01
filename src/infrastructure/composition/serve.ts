/** `atelier serve`: runs the server until it is stopped, and gives you the link that signs you in. */
import type { InMemoryEventBus } from "../adapters/events/in-memory-event-bus.ts";
import { activateIfAlone } from "../adapters/handoff/cutover.ts";
import {
  type OpenedLink,
  openLinkInBrowser,
} from "../adapters/open-browser.ts";
import type { Disk } from "../adapters/persistence/disk.ts";
import { accountPlace } from "../shared/access.ts";
import type { UseCases } from "../shared/atelier.ts";
import { extensionApprovals } from "../shared/extension-approvals.ts";
import type { Machine } from "../shared/machine.ts";
import type { Values } from "../shared/options.ts";
import type { Program } from "../shared/program.ts";
import { DEFAULT_SERVER_PORT } from "../shared/server.ts";
import { TIMERS, type Timers } from "../shared/timers.ts";
import type { startServer } from "../web-server/server.ts";
import type { SignInLinks } from "../web-server/sign-in-links.ts";

const LINK_CHECK_MS = 5000;

export async function serve(options: {
  readonly useCases: UseCases;
  readonly events: InMemoryEventBus;
  readonly workspaceDir: string;
  readonly values: Values;
  readonly machine?: Machine;
  readonly program: Program;
}): Promise<void> {
  const { useCases, events, workspaceDir, values, machine, program } = options;
  const say = (text: string) => program.out(`${text}\n`);
  const login = loginFor(values, machine, program);
  const place = await placeFor(values);

  // They come first, because an initiative can use the Playbook of one.
  const { ExtensionHost } = await import("../web-server/extension-host.ts");
  const extensionHost = new ExtensionHost({
    workspaceDir,
    useCases,
    approvals: extensionApprovals(workspaceDir, login),
  });
  await extensionHost.load();
  await useCases.checkVersions.checkVersions();

  const selfDev = Boolean(values["self-dev"]);
  // A server that reloads itself starts while programs from before the change still run.
  if (!selfDev && !program.bunOptions.includes("--watch")) {
    const hint = await activateIfAlone(workspaceDir, { disk: machine?.disk });
    if (hint) say(`[atelier] ${hint}`);
  }
  const { startServer: start } = await import("../web-server/server.ts");
  const { promise: stopped, resolve: stop } = Promise.withResolvers<void>();
  const forgetStop = program.onStop(stop);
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
        say(
          `[atelier] The extension "${name}" ${approval === "new" ? "is new" : "changed"}. Open Atelier in the browser to look at it and allow it.`,
        );
      }
      say(
        `Atelier running at http://localhost:${server.port} (workspace: ${workspaceDir}${selfDev ? ", self-dev" : ""})`,
      );
      for (const line of aboutPlace(place, server.port ?? 0)) say(line);
      const give = async (always: boolean) => {
        await forget();
        forget = await giveLink(signInLinks, {
          always,
          inTerminal: program.inTerminal,
          say,
          ...(machine?.browser ? { browser: machine.browser } : {}),
          disk: machine?.disk,
        });
      };
      await give(values["bootstrap-token"]);
      onNewSigningKey = () => {
        say(
          "[atelier] There is a new signing key, so everybody is signed out.",
        );
        give(true).catch((err) => program.err(`[atelier] ${err}\n`));
      };
      const problem = await Promise.race([stopped, closed]);
      if (problem) throw problem;
    } finally {
      await forget();
      await close();
    }
  } finally {
    forgetStop();
  }
}

type Place = Pick<
  Parameters<typeof startServer>[0],
  "port" | "publicAddress" | "listenAddress"
>;

/** Where the server listens, and at which address other machines reach it. */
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
      : { port: port ?? DEFAULT_SERVER_PORT }),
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

function loginFor(
  values: Values,
  machine: Machine | undefined,
  { inTerminal }: Program,
) {
  const acceptNewSigningKey = values["new-signing-key"];
  if (acceptNewSigningKey && !inTerminal) {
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
    readonly disk?: Disk | undefined;
    readonly timers?: Timers;
  },
): Promise<() => Promise<void>> {
  const { always, inTerminal, say, browser, disk, timers } = options;
  const link = always ? await links.make() : await links.first();
  if (!link) return async () => {};
  if (inTerminal) {
    say(
      `\nSign in with this link. It works once, in the next 10 minutes:\n\n  ${link}\n`,
    );
    return async () => {};
  }
  const opened = await openLinkInBrowser(link, {
    ...browser,
    disk,
  }).catch(() => null);
  if (!opened) {
    say(
      "[atelier] You have to sign in, and Atelier could not open a browser. Run this command in a terminal to get a link.",
    );
    return async () => {};
  }
  say("[atelier] Your browser opened to sign you in.");
  return forgetWhenUsed(opened, () => links.works(link), timers);
}

/** Deletes the file with the link once nobody can sign in with it any more. */
function forgetWhenUsed(
  { forget }: OpenedLink,
  works: () => Promise<boolean>,
  timers: Timers = TIMERS,
): () => Promise<void> {
  const stop = timers.every(LINK_CHECK_MS, () => {
    void works().then(async (isGood) => {
      if (isGood) return;
      stop();
      await forget();
    });
  });
  return async () => {
    stop();
    await forget();
  };
}
