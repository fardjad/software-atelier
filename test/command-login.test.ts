import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { trialMachine } from "../scripts/trial-machine.ts";
import type { IssuedKey } from "../src/application/access/index.ts";
import { MOST_WAITING } from "../src/application/access/request-access/request-access.ts";
import type { SecretStore } from "../src/infrastructure/adapters/secret-store.ts";
import { serverAddressFile } from "../src/infrastructure/shared/server.ts";
import { shellQuote } from "../src/infrastructure/shared/shell-quote.ts";
import { connectPrompt } from "../src/infrastructure/web-ui/agents/connect-prompt.ts";
import type { Limits } from "../src/model/index.ts";
import { moveTime } from "./support/clock.ts";
import { testDisk } from "./support/memory-disk.ts";
import { startHere } from "./support/program.ts";
import { serverWithLogin } from "./support/server.ts";
import { aMoment, turn } from "./support/turns.ts";
import { everyText } from "./support/workspace.ts";

let web: Awaited<ReturnType<typeof serverWithLogin>>;
const cleanups: (() => unknown)[] = [];
beforeEach(async () => {
  web = await serverWithLogin({ second: "Second" });
});
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
  await web[Symbol.asyncDispose]();
});

type Store = "there" | "missing" | "locked";

const isLocked = () => Promise.reject(new Error("The store is locked."));
const LOCKED: SecretStore = { get: isLocked, set: isLocked, delete: isLocked };

/** Starts `atelier` in a folder outside of the workspace. */
function start(
  args: readonly string[],
  options: {
    readonly store?: Store;
    readonly env?: Record<string, string>;
    readonly input?: string;
  } = {},
) {
  const { store = "there", env, input } = options;
  const { folder } = web.machine;
  const machine = trialMachine(folder, {
    passwordStore: store === "there",
    disk: testDisk,
  });
  const program = startHere(args, {
    cwd: folder,
    movesTime: true,
    machine: store === "locked" ? { ...machine, secrets: LOCKED } : machine,
    ...(env ? { env } : {}),
    ...(input === undefined ? {} : { input }),
  });
  cleanups.push(program.stop);
  const output = () => program.out() + program.err();
  let isOver = false;
  const done = program.ended.then((code) => {
    isOver = true;
    return { code, output: output() };
  });
  return { done, output, isOver: () => isOver };
}
const run = (...args: Parameters<typeof start>) => start(...args).done;
const here = () => ["--workspace", web.dir];

const post = (path: string, body: object, key: IssuedKey | null = null) =>
  web.ask(key, "POST", `/api/access-requests${path}`, body);

/** Runs `auth request`, and allows it as somebody in a browser would. */
async function signIn(
  args: readonly string[] = ["auth", "request", ...here()],
  options: Parameters<typeof start>[1] & {
    readonly as?: IssuedKey;
    readonly block?: readonly string[];
  } = {},
) {
  const program = start(args, options);
  let code: string | undefined;
  while (!code && !program.isOver()) {
    await turn();
    code = /^Code: (\S+)$/m.exec(program.output())?.[1];
  }
  if (!code) return { ...(await program.done), code };
  const by = options.as ?? web.keys.admin;
  const allowed = await post(
    "/allow",
    { code, name: "Agents", block: options.block ?? [] },
    by,
  );
  expect(allowed.status).toBe(200);
  return { ...(await program.done), code };
}

const loginsFile = () => join(web.machine.folder, "config", "logins.json");
const everyKey = async () =>
  (await web.access.manageKeys.list(web.keys.admin.key.id)).map((e) => e.key);

test("an agent signs in with only a code that you type in the browser", async () => {
  const before = await run(["page", "list", ...here()]);
  expect(before.code).toBe(1);
  expect(before.output).toContain("Nothing was changed. You have no key");
  expect(before.output).toContain(
    `auth request --workspace ${shellQuote(web.dir)}`,
  );

  const { code, output } = await signIn();
  expect(output).toContain('as Sam, with the key "Agents"');
  expect(output).toContain(`http://localhost:${web.url.port}/allow`);
  const page = await fetch(new URL("/allow", web.url));
  expect(page.headers.get("Content-Type")).toContain("text/html");
  expect((await run(["page", "list", ...here()])).code).toBe(0);

  const who = await run(["auth", "whoami", "--format", "json", ...here()]);
  const info = JSON.parse(who.output);
  expect(info).toMatchObject({ person: "Sam", kind: "cli", name: "Agents" });
  expect(info.permissions).toContain("send-work");

  // Neither the output nor the workspace has the key, or a code that works.
  const { [Object.keys(await secrets())[1] ?? ""]: key = "" } = await secrets();
  expect(key).toStartWith("eyJ");
  expect(output).not.toContain(key);
  const link = await web.web.signInLinks?.make();
  for (const { path, text } of await everyText(web.dir)) {
    for (const secret of [key, code ?? "", link?.split("=")[1] ?? "", "eyJ"]) {
      expect([path, text.includes(secret)]).toEqual([path, false]);
    }
  }
  expect(await testDisk.read(loginsFile())).not.toContain("eyJ");

  const again = await signIn();
  expect(again.code).toBeUndefined();
  expect(again.output).toContain("signed in to");

  expect((await run(["auth", "logout", ...here()])).output).toContain(
    "does not work any more",
  );
  expect((await everyKey()).find((k) => k.id === info.id)?.endedBy).toBe(
    "logout",
  );
  expect(await secrets()).not.toHaveProperty(["login"]);
  expect((await run(["page", "list", ...here()])).code).toBe(1);
});

const secrets = async (): Promise<Record<string, string>> =>
  JSON.parse(await testDisk.read(join(web.machine.folder, "secrets.json")));

test("a code works once, for 10 minutes, and only for who asked", async () => {
  const { requestAccess } = web.access;
  const admin = web.keys.admin.key.id;
  const { code, secret } = await requestAccess.ask("cli");
  expect(code).toMatch(/^[B-Z]{4}-[B-Z]{4}$/);
  expect(await requestAccess.collect(secret)).toBeNull();
  // Capital letters and the hyphen make no difference.
  await requestAccess.allow(admin, ` ${code.toLowerCase().replace("-", " ")}`, {
    name: "Agents",
  });
  await expect(requestAccess.look(admin, code)).rejects.toThrow("code");
  await expect(requestAccess.collect(code)).rejects.toThrow("code");
  const issued = await requestAccess.collect(secret);
  expect(issued?.key).toMatchObject({ kind: "cli", madeBy: admin });
  await expect(requestAccess.collect(secret)).rejects.toThrow("code");

  // It ends with the key that allowed it.
  const ann = await web.invite("Ann", {
    lists: { allow: "everything", block: [] },
  });
  const next = await requestAccess.ask("cli");
  await requestAccess.allow(ann.key.id, next.code, { name: "Agents" });
  await web.access.manageKeys.end(admin, ann.key.id);
  await expect(requestAccess.collect(next.secret)).rejects.toThrow("code");

  const controller = await requestAccess.ask("controller");
  const bob = await web.invite("Bob", {
    lists: { allow: "everything", block: [] },
  });
  await expect(
    requestAccess.allow(bob.key.id, controller.code, { name: "x" }),
  ).rejects.toThrow("Only an admin");
  // An agent cannot allow itself.
  await expect(
    requestAccess.look(web.keys.cli.key.id, controller.code),
  ).rejects.toThrow("Only a person");
});

test("whoever asks too often keeps nobody else out", async () => {
  const oldest = await (await post("", { kind: "cli" })).json();
  for (let i = 1; i < MOST_WAITING; i++) await post("", { kind: "cli" });
  const first = await (await post("", { kind: "cli" })).json();
  const gone = await post("/collect", { secret: oldest.secret });
  expect(gone.status).toBe(400);
  const collect = () => post("/collect", { secret: first.secret });
  expect(await (await collect()).json()).toEqual({ key: null });
  expect((await collect()).status).toBe(429);
  const { code } = first;
  const allow = { code, name: "Agents", block: [] };
  expect((await post("/allow", allow, web.keys.admin)).status).toBe(200);
  moveTime(1000);
  expect((await (await collect()).json()).key).toStartWith("eyJ");
});

test("without a password store, the login is in a file", async () => {
  const store = "missing";
  const { output } = await signIn(undefined, { store });
  expect(output).toContain("no password store");
  expect(await testDisk.read(loginsFile())).toContain("eyJ");
  expect((await run(["page", "list", ...here()], { store })).code).toBe(0);
});

test("a password store that does not open stops it, and nothing is saved", async () => {
  const store = "locked";
  const { code, output } = await signIn(undefined, { store });
  expect(code).toBeUndefined();
  expect(output).toContain("The store is locked.");
  expect(testDisk.kind(loginsFile())).toBeNull();
  // A key from a variable needs no store.
  const env = { ATELIER_KEY: web.keys.cli.token };
  const list = ["page", "list", ...here()];
  expect((await run(list, { store, env })).code).toBe(0);
});

test("a login has no more than the browser key that allowed it, and what was left", async () => {
  const [first] = (
    await web.useCases.manageInitiatives.listInitiatives()
  ).filter((i) => i.id === "first");
  const { localNameOf } = await import("../src/model/index.ts");
  const limits: Limits = {
    lists: { allow: "everything", block: [] },
    initiatives: first ? [localNameOf(first)] : [],
  };
  const ann = await web.invite("Ann", limits);
  await signIn(undefined, { as: ann, block: ["write"] });
  const list = (initiative: string) =>
    run(["page", "list", "--initiative", initiative, ...here()]);
  expect((await list("first")).code).toBe(0);
  expect((await list("second")).output).toContain("second");
  expect((await list("second")).code).toBe(1);
  const update = ["initiative", "update", "--goal", "x"];
  const refused = await run([...update, "--initiative", "first", ...here()]);
  expect(refused.code).toBe(1);
  expect(refused.output).toContain('"write"');
  const { output } = await run(["auth", "whoami", ...here()]);
  expect(output).toMatch(/Initiatives: first-\S+$/m);
  expect(output).not.toMatch(/Permissions: .*write/);
});

test("`listen` ends with the same message, and works with a login", async () => {
  const listen = ["listen", "--agent", "owl", "--initiative", "first"];
  const refused = await run([...listen, ...here()]);
  expect(refused.code).toBe(1);
  expect(refused.output).toContain("auth request");

  await signIn();
  const listening = start([...listen, ...here()]);
  await aMoment();
  expect(listening.isOver()).toBe(false);
  await run(["auth", "logout", ...here()]);
  // It says that the key ended or that there is none, by what it finds first.
  expect((await listening.done).output).toContain("auth request");
});

test("a key from a variable wins, and works in its workspace only", async () => {
  const { token } = web.keys.cli;
  const env = { ATELIER_KEY: token };
  const who = await run(["auth", "whoami", ...here()], { env });
  expect(who.output).toContain("from ATELIER_KEY");

  const wrong = { ...env, ATELIER_PUBLIC_KEY: "A".repeat(43) };
  const list = ["page", "list", ...here()];
  const refused = await run(list, { env: wrong });
  expect(refused.output).toContain("No key was sent");

  const ended = await web.make("cli");
  await web.access.manageKeys.end(web.keys.admin.key.id, ended.key.id);
  const old = await run(list, { env: { ATELIER_KEY: ended.token } });
  expect(old.output).toContain("The key in ATELIER_KEY does not work");

  // From a folder without a workspace, as in a container.
  const elsewhere = ["page", "list", "--workspace", join(web.dir, "../none")];
  const full = {
    ...env,
    ATELIER_ADDRESS: web.url.origin,
    ATELIER_PUBLIC_KEY: web.keys.cli.publicKey,
  };
  expect((await run(elsewhere, { env: full })).code).toBe(0);
  const plain = { ...full, ATELIER_ADDRESS: "http://atelier.example.com" };
  expect((await run(elsewhere, { env: plain })).output).toContain("https");

  // `https` shows only the address, so the command has to know whose server it is.
  const far = Bun.serve({
    hostname: "atelier.example.com",
    port: 443,
    fetch: ({ url }) => {
      const { pathname, search } = new URL(url);
      return fetch(new URL(pathname + search, web.url));
    },
  });
  cleanups.push(() => far.stop(true));
  const unknown = { ...env, ATELIER_ADDRESS: "https://atelier.example.com" };
  const answer = await run(elsewhere, { env: unknown });
  expect(answer.output).toContain("Set ATELIER_PUBLIC_KEY");
});

test("`auth login` takes a key for the command line, and ends the one before", async () => {
  const { origin } = web.url;
  const login = (key: IssuedKey, publicKey = key.publicKey) =>
    run(["auth", "login", origin, `--public-key=${publicKey}`, ...here()], {
      input: `${key.token}\n`,
    });
  // One in 64 keys starts with a hyphen, which looks like an option.
  const wrong = await login(web.keys.cli, `-${"A".repeat(42)}`);
  expect(wrong.output).toContain("does not have this public key");
  expect((await login(web.keys.admin)).output).toContain(
    "no key for the command line",
  );
  const isEnded = async ({ key }: IssuedKey) =>
    (await everyKey()).find((k) => k.id === key.id)?.endedBy;
  expect((await login(web.keys.cli)).code).toBe(0);
  // The same key again stays.
  expect((await login(web.keys.cli)).code).toBe(0);
  expect(await isEnded(web.keys.cli)).toBeUndefined();
  const next = await web.make("cli");
  expect((await login(next)).code).toBe(0);
  expect(await isEnded(web.keys.cli)).toBe("logout");
  expect((await run(["page", "list", ...here()])).code).toBe(0);
});

test("a folder whose server is elsewhere is bound to its login by its random id", async () => {
  const { origin } = web.url;
  const copy = web.machine.workspaceDir;
  const list = async (dir: string) =>
    (await run(["page", "list", "--workspace", dir])).code;
  const from = (dir: string) =>
    signIn(["auth", "request-from", origin, "--workspace", dir]);

  const one = await copy("one");
  expect(await list(one)).toBe(1);
  expect((await from(one)).code).toBeDefined();
  expect(await list(one)).toBe(0);
  // Git leaves out everything that belongs to this machine.
  expect(await testDisk.read(join(one, ".local/.gitignore"))).toBe(
    "*\n!.gitignore\n",
  );

  // Another copy uses the login that works, without a code.
  const two = await copy("two");
  expect((await from(two)).code).toBeUndefined();
  expect([await list(one), await list(two)]).toEqual([0, 0]);

  // Another project in the same folder has no login.
  await testDisk.removeTree(one);
  await copy("one");
  expect(await list(one)).toBe(1);
  expect(await list(two)).toBe(0);
});

test("an agent on another machine works with only what the copied prompt says", async () => {
  const prompt = connectPrompt({
    name: "Owl",
    roles: [],
    initiative: { id: "first", title: "First" },
    system: "unknown",
    url: web.url.origin,
    shared: false,
  });
  expect(prompt).not.toContain(web.dir);
  /** What a shell makes of a command without quotes. */
  const wordsOf = (command = "") => {
    expect(command).not.toMatch(/['"\\$]/);
    return command.split(" ").slice(1);
  };
  const [request, skill, listen] = [
    ...prompt.matchAll(/`(atelier [^`]+)`/g),
  ].map(([, command]) => wordsOf(command));
  if (!request || !skill || !listen) throw new Error("Commands are missing");
  expect((await signIn(request)).code).toBeDefined();
  expect(await run(skill)).toMatchObject({
    code: 0,
    output: expect.stringContaining("atelier finish"),
  });

  const { admin } = web.keys;
  const workAfter = async (body: string, command: readonly string[]) => {
    await web.json(admin, "POST", "/api/initiatives/first/comments", {
      phase: "discuss",
      target: { kind: "phase", id: "discuss" },
      body,
    });
    await web.json(admin, "POST", "/api/initiatives/first/comments/send", {});
    const work = JSON.parse((await run(command)).output);
    expect(work.tasks[0].message).toContain(body);
    return work;
  };
  const first = await workAfter("One", listen);
  const finished = await run([
    ...["finish", first.tasks[0].id, "--claim", first.claimId],
    ...["--as", "done", "--summary", "Done"],
  ]);
  const again = /^listenAgain: (.*)$/m.exec(finished.output)?.[1];
  expect(again).toBe(first.nextStep.listenAgain);
  await workAfter("Two", wordsOf(again));
});

test("what a sandbox rule cannot tell apart is refused", async () => {
  const wrong = await run(["auth", "request", web.url.origin, ...here()]);
  expect(wrong.code).toBe(1);
  expect(wrong.output).toContain("auth request-from");
  for (const action of ["login", "logout", "request-from"]) {
    const { code, output } = await run([
      "auth",
      ...here(),
      action,
      web.url.origin,
    ]);
    expect(code).toBe(1);
    expect(output).toContain("directly after `auth`");
  }
  expect(testDisk.kind(loginsFile())).toBeNull();
});

/** Passes on what the real server says, or changes it, and keeps what it gets. */
function impostor(change: (status: Record<string, unknown>) => object) {
  const got: { path: string; key: string | null }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { pathname, search } = new URL(request.url);
      got.push({ path: pathname, key: request.headers.get("Authorization") });
      const real = await fetch(new URL(pathname + search, web.url));
      return Response.json(change(await real.json()));
    },
  });
  cleanups.push(() => server.stop(true));
  const address = `http://localhost:${server.port}`;
  return { got, address };
}

test("no key goes to a server that does not prove that it is yours", async () => {
  await signIn();
  const register = (url: string) =>
    testDisk.write(serverAddressFile(web.dir), JSON.stringify({ url }));
  const list = ["page", "list", ...here()];

  // It repeats what the real one tells everybody, with a signature that does not fit.
  const fake = impostor((status) => ({
    ...status,
    proof: {
      ...(status.proof as object),
      address: fake.address,
      signature: "A".repeat(86),
    },
  }));
  await register(fake.address);
  expect((await run(list)).output).toContain("is not the Atelier server");
  const from = ["auth", "request-from", fake.address, ...here()];
  expect((await run(from)).output).toContain("is not the Atelier server");

  // It only leaves the proof out. Then it also gets no command.
  const silent = impostor(({ proof: _proof, ...status }) => status);
  await register(silent.address);
  expect((await run(list)).output).toContain("did not show that it is yours");
  const withKey = { env: { ATELIER_KEY: web.keys.cli.token } };
  expect((await run(list, withKey)).output).toContain("did not show");

  // It passes on the proof, as an SSH tunnel with another port does.
  const tunnel = impostor((status) => status);
  await register(tunnel.address);
  expect((await run(list)).output).toContain("the same port on both ends");

  const got = [...fake.got, ...silent.got, ...tunnel.got];
  expect(got.length).toBeGreaterThan(4);
  expect(silent.got.map(({ path }) => path)).not.toContain("/api/command");
  expect(got.filter(({ key }) => key !== null)).toEqual([]);
});
