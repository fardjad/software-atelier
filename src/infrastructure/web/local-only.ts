/** The server listens here, so other devices cannot connect. */
export const LOCAL_ADDRESS = "127.0.0.1";

const LOCAL_HOSTNAMES = new Set(["localhost", LOCAL_ADDRESS, "[::1]"]);

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * Stopgap until Atelier has authentication: a website open in the same browser can still reach a
 * local server. Checking `Host` blocks DNS rebinding, and checking `Origin` blocks requests that
 * another site sends.
 */
export function rejectNonLocalRequest(request: Request): Response | null {
  const host = request.headers.get("host") ?? "";
  const hostname = parseUrl(`http://${host}`)?.hostname;
  if (!hostname || !LOCAL_HOSTNAMES.has(hostname)) {
    return Response.json(
      { error: "Atelier only accepts requests addressed to localhost." },
      { status: 403 },
    );
  }
  const origin = request.headers.get("origin");
  if (origin !== null && parseUrl(origin)?.host !== host) {
    return Response.json(
      { error: "Atelier does not accept requests from other websites." },
      { status: 403 },
    );
  }
  return null;
}
