/**
 * Where the web app listens, and at which addresses it answers. That is this machine, and with a
 * public address also what a proxy passes on.
 */
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";

const V4 = "127.0.0.1";
const V6 = "::1";
const EVERY_V4 = "0.0.0.0";
const EVERY = "::";

const LOCAL_HOSTNAMES = new Set(["localhost", V4, `[${V6}]`]);

const parseUrl = (value: string): URL | null => URL.parse(value);

/**
 * Checks `--public-address`. The proxy there has a certificate, because keys go over the
 * connection. A path would share the address with other programs, which could then read the key
 * that the browser keeps for it.
 */
export function publicAddressIn(text: string): string {
  const url = parseUrl(text);
  if (url?.protocol !== "https:") {
    throw new Error(
      `The public address has to start with https://, such as https://atelier.example.com, and not be "${text}". A proxy encrypts the connections, because everybody on the way could read the keys otherwise.`,
    );
  }
  if (url.href !== `${url.origin}/`) {
    throw new Error(
      `The public address has to be a name of its own, such as https://atelier.example.com, without a path or a user. "${text}" is more than that.`,
    );
  }
  return url.origin;
}

/** Checks `--listen-address`, on which a proxy of another machine reaches the web app. */
export function listenAddressIn(
  text: string,
  publicAddress: string | undefined,
): string {
  const address = text.replace(/^\[(.*)\]$/, "$1");
  if (!isIP(address)) {
    throw new Error(
      `"${text}" is no IP address. Give one of this machine, or 0.0.0.0 for all of them.`,
    );
  }
  if (publicAddress === undefined) {
    throw new Error(
      "--listen-address needs --public-address as well. Other machines reach Atelier only through a proxy that encrypts the connections.",
    );
  }
  return address;
}

/** Every address at which the web app is there. The first one is for links. */
export const ownAddresses = (
  port: number,
  publicAddress?: string,
): readonly [string, ...string[]] => {
  const local = [
    `http://localhost:${port}`,
    `http://${V4}:${port}`,
    `http://[${V6}]:${port}`,
  ] as const;
  return publicAddress ? [publicAddress, ...local] : local;
};

const isInUse = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "EADDRINUSE";

interface Listening {
  readonly port?: number | undefined;
  readonly stop: (closeActive?: boolean) => Promise<void>;
}

/** An address for all networks is one for this machine too, so there it takes its place. */
function placesToListen(also: string | undefined, hasV6: boolean) {
  if (also === EVERY && hasV6) return [EVERY];
  const local = [also === EVERY_V4 ? EVERY_V4 : V4, ...(hasV6 ? [V6] : [])];
  return also && !local.includes(also) ? [...local, also] : local;
}

/**
 * Listens on both addresses that `localhost` can mean. Otherwise another program could listen on
 * the second one at the same port, and get the keys that a browser sends to `localhost`.
 */
export function listenOnOwn<T extends Listening>(
  port: number,
  listen: (hostname: string, port: number) => T,
  {
    also,
    hasV6 = Object.values(networkInterfaces())
      .flat()
      .some((i) => i?.address === V6),
  }: { readonly also?: string | undefined; readonly hasV6?: boolean } = {},
): { readonly main: T; readonly stop: () => Promise<void> } {
  const [first = V4, ...others] = placesToListen(also, hasV6);
  // Without a port, the first one is chosen by the system, and can be taken on another address.
  for (let tries = 0; ; tries++) {
    const all = [listen(first, port)];
    const stop = async () => {
      await Promise.all(all.map((one) => one.stop(true)));
    };
    try {
      const [main] = all as [T];
      for (const place of others) all.push(listen(place, main.port ?? port));
      return { main, stop };
    } catch (error) {
      void stop();
      if (port !== 0 || !isInUse(error) || tries === 20) throw error;
    }
  }
}

const refuse = (error: string) => Response.json({ error }, { status: 403 });

/** Which addresses count for a request. */
export interface OwnAddress {
  /** Of a proxy, or where a program serves the app itself. */
  readonly address?: string | undefined;
  /** Whether it is also there under the names of this machine. */
  readonly isLocal: boolean;
  /** Whether another website may send this one. */
  readonly fromAnywhere?: boolean;
}

/** A request that never went over a network has no such header. */
const hostOf = (request: Request): string =>
  request.headers.get("host") ?? new URL(request.url).host;

/** Whether a request came to exactly this address. A proxy passes the `Host` on as it is. */
const cameTo = (request: Request, address: string): boolean => {
  const { protocol, host } = new URL(address);
  return parseUrl(`${protocol}//${hostOf(request)}`)?.host === host;
};

/**
 * A website that is open in the same browser can reach a local server. Checking `Host` blocks DNS
 * rebinding, and checking `Origin` blocks requests that another site sends.
 */
export function rejectForeignRequest(
  request: Request,
  { address, isLocal, fromAnywhere = false }: OwnAddress,
): Response | null {
  const host = hostOf(request);
  const isThere = address !== undefined && cameTo(request, address);
  const hostname = parseUrl(`http://${host}`)?.hostname;
  if (
    !isThere &&
    !(isLocal && hostname !== undefined && LOCAL_HOSTNAMES.has(hostname))
  ) {
    const names = [
      ...(address ? [address] : []),
      ...(isLocal ? ["localhost"] : []),
    ];
    return refuse(
      `Atelier only accepts requests addressed to ${names.join(" or ")}.`,
    );
  }
  const origin = request.headers.get("origin");
  if (origin === null || fromAnywhere) return null;
  const isSame = isThere
    ? parseUrl(origin)?.origin === address
    : parseUrl(origin)?.host === host;
  return isSame
    ? null
    : refuse("Atelier does not accept requests from other websites.");
}

/**
 * The request with the address that the browser shows. The connection of a proxy has no
 * encryption, so without this the web app would take itself for one without it as well.
 */
export function asSentTo(
  request: Request,
  publicAddress: string | undefined,
): Request {
  if (!publicAddress || !cameTo(request, publicAddress)) return request;
  const { pathname, search } = new URL(request.url);
  return new Request(`${publicAddress}${pathname}${search}`, request);
}
