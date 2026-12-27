/** An MCP server for tests that needs a login in the browser, and the service that gives it. */
export function startLoginServer() {
  let count = 0;
  const valid = { access: "", refresh: "" };
  const issued: string[] = [];
  /** How often somebody exchanged a refresh token. */
  let refreshes = 0;
  let clientName = "";
  let expiresIn = 3600;
  const issue = () => {
    count++;
    valid.access = `access-${count}`;
    valid.refresh = `refresh-${count}`;
    issued.push(valid.access);
    return Response.json({
      access_token: valid.access,
      refresh_token: valid.refresh,
      token_type: "Bearer",
      expires_in: expiresIn,
    });
  };
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      const { origin, pathname } = url;
      if (pathname.startsWith("/.well-known/oauth-protected-resource")) {
        return Response.json({
          resource: `${origin}/mcp`,
          authorization_servers: [origin],
        });
      }
      if (pathname.startsWith("/.well-known/")) {
        return Response.json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["none"],
          code_challenge_methods_supported: ["S256"],
        });
      }
      if (pathname === "/register") {
        const client = (await request.json()) as { client_name: string };
        clientName = client.client_name;
        return Response.json({ ...client, client_id: "c1" }, { status: 201 });
      }
      if (pathname === "/authorize") {
        // The person agrees right away.
        const back = new URL(url.searchParams.get("redirect_uri") ?? "");
        back.searchParams.set("code", "code");
        back.searchParams.set("state", url.searchParams.get("state") ?? "");
        return Response.redirect(back.href, 302);
      }
      if (pathname === "/token") {
        const form = new URLSearchParams(await request.text());
        if (form.get("grant_type") === "refresh_token") {
          if (form.get("refresh_token") !== valid.refresh) {
            return Response.json({ error: "invalid_grant" }, { status: 400 });
          }
          refreshes++;
        }
        return issue();
      }
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const token = request.headers.get("authorization")?.slice(7);
      if (!token || token !== valid.access) {
        return new Response(null, {
          status: 401,
          headers: {
            "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
          },
        });
      }
      const { id, method, params } = (await request.json()) as {
        readonly id?: number;
        readonly method: string;
        readonly params?: { readonly protocolVersion?: string };
      };
      if (id === undefined) return new Response(null, { status: 202 });
      const answers: Record<string, unknown> = {
        initialize: {
          protocolVersion: params?.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "test", version: "1" },
        },
        "tools/list": {
          tools: [
            {
              name: "whoami",
              description: "Says who you are",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        },
        "tools/call": {
          content: [{ type: "text", text: "signed in as Kim" }],
        },
        ping: {},
      };
      return Response.json({
        jsonrpc: "2.0",
        id,
        ...(answers[method]
          ? { result: answers[method] }
          : { error: { code: -32601, message: "Unknown method" } }),
      });
    },
  });
  return {
    url: `http://localhost:${server.port}/mcp`,
    /** Every token that it gave out. */
    issued,
    refreshes: () => refreshes,
    clientName: () => clientName,
    /** From now on, the current token does not work any more. */
    expire: () => {
      valid.access = "";
    },
    /** Nobody can renew a login any more either. */
    revoke: () => {
      valid.access = "";
      valid.refresh = "";
    },
    setLifetime: (seconds: number) => {
      expiresIn = seconds;
    },
    stop: () => server.stop(true),
  };
}
