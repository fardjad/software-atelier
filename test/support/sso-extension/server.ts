/**
 * An extension that signs people in. It uses only the public types, as one of a company would. The
 * provider, which the test plays, says what each account may do now.
 */
import type { AuthProvider } from "software-atelier";

export const id = "acme-login";

export const auth: AuthProvider = {
  title: "Acme",
  issuer: "https://login.acme.example",
  startSignIn: async (callbackUrl) => {
    const state = crypto.randomUUID();
    const address = new URL("https://login.acme.example/authorize");
    address.searchParams.set("redirect_uri", callbackUrl);
    address.searchParams.set("state", state);
    return new Response(null, {
      status: 302,
      headers: {
        Location: address.href,
        "Set-Cookie": `acme-state=${state}; Path=/api/sso; HttpOnly`,
      },
    });
  },
  finishSignIn: async (request) => {
    const answer =
      request.method === "POST"
        ? await request.formData()
        : new URL(request.url).searchParams;
    const state = /acme-state=([\w-]+)/.exec(
      request.headers.get("Cookie") ?? "",
    )?.[1];
    if (!state || answer.get("state") !== state) return undefined;
    return {
      externalId: String(answer.get("account")),
      name: String(answer.get("name")),
      claims: { groups: answer.getAll("group") },
    };
  },
  rightsOf: async (externalId) => {
    const account = new URL(
      `/accounts/${externalId}`,
      "https://login.acme.example",
    );
    const answer = await fetch(account);
    if (answer.status === 404) return undefined;
    if (!answer.ok) throw new Error("The provider does not answer.");
    return answer.json();
  },
};
