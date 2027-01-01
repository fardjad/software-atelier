import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createKeySuppliers } from "../src/infrastructure/adapters/key-suppliers.ts";
import {
  MissingSecretStoreError,
  type SecretStore,
} from "../src/infrastructure/adapters/secret-store.ts";
import {
  createModelAccesses,
  readRetention,
} from "../src/infrastructure/controller/model-access.ts";
import { modelErrorKind } from "../src/infrastructure/shared/model-errors.ts";
import { KEY_VARIABLE } from "../src/infrastructure/shared/model-variables.ts";
import {
  cleanUpAgents,
  cleanups,
  setUpAgents,
} from "./support/agent-harness.ts";
import { temporaryFolder, testDisk } from "./support/memory-disk.ts";
import { until } from "./support/turns.ts";

afterEach(cleanUpAgents);

/** Answers like OpenRouter for the keys that it knows. */
function startService(keys: readonly string[]) {
  const known = new Set(keys);
  const asked: { readonly path: string; readonly key: string }[] = [];
  let models = ["a/model", "b/model"];
  let extra: readonly object[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: (request) => {
      const path = new URL(request.url).pathname;
      const key = (request.headers.get("authorization") ?? "").slice(7);
      asked.push({ path, key });
      if (path.endsWith("/moved")) return Response.redirect("/api/v1/key");
      if (path === "/api/v1/models" && !key) {
        const artificial_analysis = { intelligence_index: 59 };
        return Response.json({
          data: [{ id: "b/model", benchmarks: { artificial_analysis } }],
        });
      }
      if (!known.has(key)) {
        return Response.json(
          { error: { code: 401, message: `No auth: ${key}` } },
          { status: 401 },
        );
      }
      if (path === "/api/v1/key") return Response.json({ data: { usage: 0 } });
      if (path !== "/api/v1/models/user")
        return new Response("", { status: 404 });
      return Response.json({
        data: [
          ...models.map((id) => ({
            id,
            context_length: 1000,
            pricing: { prompt: "0.000003", completion: "0.000015" },
            supported_parameters: ["tools"],
          })),
          ...extra,
          { id: "no/tools", supported_parameters: [] },
          { broken: true },
        ],
      });
    },
  });
  cleanups.push(() => server.stop(true));
  return {
    address: `http://localhost:${server.port}/api/v1`,
    known,
    asked,
    offer: (next: string[], more: readonly object[] = []) => {
      models = next;
      extra = more;
    },
  };
}

function memoryStore() {
  const saved = new Map<string, string>();
  const store: SecretStore = {
    get: async (name) => saved.get(name) ?? null,
    set: async (name, value) => void saved.set(name, value),
    delete: async (name) => void saved.delete(name),
  };
  return { saved, store };
}

const noSuppliers = {
  names: () => [],
  supply: async () => ({ key: "" }),
};

function openAccess(
  options: Partial<Parameters<typeof createModelAccesses>[0]> = {},
) {
  const log: string[] = [];
  const access = createModelAccesses({
    store: memoryStore().store,
    suppliers: noSuppliers,
    onChange: () => {},
    log: (text) => log.push(text),
    ...options,
  });
  return { access, log };
}

describe("access to models", () => {
  test("says what helps to choose a model", async () => {
    const service = startService(["key-1"]);
    service.offer(
      ["a/model"],
      [
        {
          id: "z/tiers",
          pricing: {
            prompt: "0.0000001",
            completion: "0.0000005",
            overrides: [
              {
                min_prompt_tokens: 100_000,
                prompt: "0.0000005",
                completion: "0.0000025",
              },
              {
                min_prompt_tokens: 1,
                utc_start: 3,
                prompt: "9",
                completion: "9",
              },
            ],
          },
          benchmarks: {
            artificial_analysis: {
              intelligence_index: 34,
              coding_agent_index: null,
            },
          },
        },
      ],
    );
    const { access } = openAccess();
    await access.open([]);
    await access.save({
      address: service.address,
      source: "key",
      key: "key-1",
    });
    expect(access.state().models).toEqual([
      {
        id: "a/model",
        price: "$3 in and $15 out, per million tokens",
        brief: "$3 / $15",
      },
      {
        id: "z/tiers",
        price: "$0.1 in and $0.5 out, per million tokens",
        brief: "$0.1 / $0.5, score 34",
        largePrice: "$0.5 in and $2.5 out above 100,000 tokens",
        scores: { intelligence: 34 },
      },
    ]);
  });

  test("knows which models are available without keeping prompts", () => {
    const list = readRetention({
      data: [
        { model_id: "a", safety_retention: true },
        { model_id: "a", safety_retention: false },
        { model_id: "b", safety_retention: true },
        { model_id: "c" },
      ],
    });
    expect(Object.fromEntries(list)).toEqual({
      a: "none",
      b: "flagged",
      c: "none",
    });
  });

  test("keeps a key for one initiative, and never sends it to another address", async () => {
    const eu = startService(["key-1", "key-2"]);
    const { saved, store } = memoryStore();
    const { access } = openAccess({ store });
    await access.open(["hyperagentic.editor"]);
    expect(access.problem("hyperagentic.editor")).toContain("no key");
    await access.save({ address: eu.address, source: "key", key: "key-1" });
    expect(await access.keyFor("hyperagentic.editor")).toEqual({
      address: eu.address,
      key: "key-1",
    });
    expect(access.modelsFor("hyperagentic.editor")?.map((m) => m.id)).toEqual([
      "a/model",
      "b/model",
    ]);
    expect(access.state().models[0]?.price).toStartWith("$3 in and $15 out");
    // The list for a key has no scores, but the public one does.
    expect(access.state().models.map((m) => m.scores)).toEqual([
      undefined,
      { intelligence: 59 },
    ]);
    expect(JSON.stringify(access.state())).not.toContain("key-1");
    // A new key applies to the next request.
    await access.save({ address: eu.address, source: "key", key: "key-2" });
    expect((await access.keyFor("hyperagentic.editor")).key).toBe("key-2");
    // It is still there after a restart.
    const again = openAccess({ store }).access;
    await again.open(["hyperagentic.editor"]);
    expect((await again.keyFor("hyperagentic.editor")).key).toBe("key-2");
    expect([...saved.keys()]).toEqual(["models"]);

    const elsewhere = startService([]);
    await access.save({ address: elsewhere.address, source: "key" });
    expect(elsewhere.asked).toEqual([]);
    expect(access.problem("hyperagentic.editor")).toContain("no key");
  });

  test("a role keeps its key from before roles had namespaces", async () => {
    const service = startService(["own"]);
    const { saved, store } = memoryStore();
    const before = openAccess({ store }).access;
    await before.open([]);
    await before.save({
      address: service.address,
      source: "key",
      key: "own",
      roleId: "editor",
    });

    const roles = ["assistant", "hyperagentic.editor"];
    const { access, log } = openAccess({ store });
    await access.open(roles);
    expect(await access.keyFor("hyperagentic.editor")).toEqual({
      address: service.address,
      key: "own",
    });
    expect([...saved.keys()]).toEqual(["models/hyperagentic.editor"]);
    expect(log).toEqual([]);
  });

  test("a key stays where it is if two roles could have had it", async () => {
    const { saved, store } = memoryStore();
    saved.set("models/editor", "{}");
    await openAccess({ store }).access.open(["rfc.editor", "notes.editor"]);
    expect([...saved.keys()]).toEqual(["models/editor"]);
  });

  test("an agent with its own access does not depend on the shared key", async () => {
    const shared = startService(["shared"]);
    const own = startService(["own"]);
    own.offer(["c/model"]);
    const { saved, store } = memoryStore();
    const { access } = openAccess({ store });
    await access.open([]);
    await access.save({
      address: shared.address,
      source: "key",
      key: "shared",
    });
    await access.save({
      roleId: "hyperagentic.architect",
      address: own.address,
      source: "key",
      key: "own",
    });
    expect(await access.reject("hyperagentic.editor", "shared")).toBe(false);
    expect(access.problem("hyperagentic.editor")).toContain("rejected");
    expect(access.problem("hyperagentic.architect")).toBeUndefined();
    expect(await access.keyFor("hyperagentic.architect")).toEqual({
      address: own.address,
      key: "own",
    });
    expect(
      access.modelsFor("hyperagentic.architect")?.map((m) => m.id),
    ).toEqual(["c/model"]);
    await access.dropOwn("hyperagentic.architect");
    expect(access.problem("hyperagentic.architect")).toContain("rejected");
    expect([...saved.keys()]).toEqual(["models"]);
  });

  test("a wrong key, a used-up budget, and a refused model are different", async () => {
    const service = startService([]);
    const { access, log } = openAccess();
    await access.open([]);
    await access.save({ address: service.address, source: "key", key: "sk-x" });
    expect(access.state().sharedAccess.status).toBe("rejected");
    expect(JSON.stringify([access.state(), log])).not.toContain("sk-x");
    // The key does not follow a redirect.
    await access.save({
      address: `${service.address}/moved`,
      source: "key",
      key: "sk-x",
    });
    expect(access.state().sharedAccess.status).not.toBe("works");

    expect(modelErrorKind(401, "User not found")).toBe("key");
    expect(modelErrorKind(402, "Insufficient credits")).toBe("budget");
    expect(modelErrorKind(403, '{"limit_source":"openrouter_key_limit"}')).toBe(
      "budget",
    );
    expect(modelErrorKind(404, "No allowed providers are available")).toBe(
      "model",
    );
    expect(modelErrorKind(400, "x/y is not a valid model ID")).toBe("model");
    expect(modelErrorKind(502, "Bad gateway")).toBe("other");
  });

  test("without a password store, the key comes from one variable", async () => {
    const service = startService(["env-key"]);
    const broken: SecretStore = {
      get: async () => {
        throw new MissingSecretStoreError();
      },
      set: async () => {
        throw new MissingSecretStoreError();
      },
      delete: async () => {},
    };
    const { access, log } = openAccess({
      store: broken,
      env: {
        [KEY_VARIABLE]: `${service.address} env-key`,
        OPENROUTER_API_KEY: "from-the-terminal",
      },
    });
    await access.open([]);
    expect((await access.keyFor("hyperagentic.editor")).key).toBe("env-key");
    expect(log.join()).not.toContain("env-key");
    const without = openAccess({
      store: broken,
      env: { OPENROUTER_API_KEY: "from-the-terminal" },
    });
    await without.access.open([]);
    expect(without.access.problem("hyperagentic.editor")).toContain("no key");
    expect(without.log.join()).toContain(KEY_VARIABLE);
  });

  test("a password store that does not open gives the variable no say", async () => {
    const locked = async () => {
      throw new Error("Your password store does not open.");
    };
    const { access, log } = openAccess({
      store: { get: locked, set: locked, delete: locked },
      env: { [KEY_VARIABLE]: "env-key" },
    });
    await access.open(["hyperagentic.editor"]);
    expect(access.problem("hyperagentic.editor")).toContain("no key");
    expect(log.join()).toContain("does not open");
  });

  test("an extension supplies keys only while you allow its code", async () => {
    const service = startService(["ext-1", "ext-2"]);
    const dir = await temporaryFolder();
    await testDisk.makeFolder(join(dir, "company"));
    const module = join(dir, "company", "server.ts");
    /** What the code did, which runs in this process. */
    const trace: string[] = [];
    Object.assign(globalThis, { traceOfSupplier: trace });
    cleanups.push(async () => {
      Reflect.deleteProperty(globalThis, "traceOfSupplier");
    });
    const write = (extra = "") =>
      testDisk.write(
        module,
        `traceOfSupplier.push("loaded");
let n = 0;
export const modelKeys = {
  getKey: async ({ roleId, rejected }) => {
    traceOfSupplier.push(\`\${roleId || "check"} \${rejected}\`);
    n++;
    if (n > 3) throw new Error("login secret-login failed");
    return { key: \`ext-\${n > 2 ? 2 : 1}\`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  },
};
${extra}`,
      );
    await write();
    let allowed = "";
    const asked: string[] = [];
    const allow = () => {
      allowed = asked.at(-1) ?? "";
    };
    /** In a controller of its own. */
    const connect = () =>
      createKeySuppliers({
        initiativeId: "ws-1",
        extensions: () => [{ name: "company", module }],
        isAllowed: async ({ folder, digest }) => {
          expect(folder).toBe("company");
          asked.push(digest);
          return digest === allowed;
        },
        disk: testDisk,
      });
    const suppliers = connect();
    const { store } = memoryStore();
    const { access, log } = openAccess({ store, suppliers });
    await access.open([]);
    await access.save({ address: service.address, source: "company" });
    expect(access.problem("hyperagentic.editor")).toContain("Allow it again");
    expect(trace).toEqual([]);
    allow();
    await access.refresh([]);
    expect(access.state().sharedAccess.status).toBe("works");
    expect((await access.keyFor("hyperagentic.editor")).key).toBe("ext-1");
    // The same key is used again until the service rejects it.
    expect((await access.keyFor("hyperagentic.editor")).key).toBe("ext-1");
    expect(await access.reject("hyperagentic.editor", "ext-1")).toBe(true);
    expect((await access.keyFor("hyperagentic.editor")).key).toBe("ext-2");
    expect(trace).toEqual([
      "loaded",
      "check false",
      "hyperagentic.editor false",
      "hyperagentic.editor true",
    ]);

    expect(await access.reject("hyperagentic.editor", "ext-2")).toBe(false);
    expect(access.problem("hyperagentic.editor")).toContain(
      "could not supply a key",
    );
    expect(JSON.stringify([access.state(), log])).not.toContain("secret-login");

    await write("// changed");
    trace.length = 0;
    const later = openAccess({ store, suppliers }).access;
    await later.open([]);
    expect(later.problem("hyperagentic.editor")).toContain("Allow it again");
    expect(trace).toEqual([]);
    // The code from before is still in memory, so this controller cannot use the new one.
    allow();
    await later.refresh([]);
    expect(later.problem("hyperagentic.editor")).toContain(
      "Restart the controller",
    );
    expect(trace).toEqual([]);
  });

  test("tasks wait for access, and continue with a new key", async () => {
    const service = startService(["good", "better"]);
    const { connect, comment, taskOf, watch } = await setUpAgents();
    const tab = await watch();
    const seen: string[] = [];
    const sent = await comment("Shorten the goals");
    const { instance, instances } = connect({}, (_setup, onChange) =>
      createModelAccesses({
        store: memoryStore().store,
        suppliers: noSuppliers,
        onChange,
        log: (text) => seen.push(text),
      }),
    );
    await until("says why", () =>
      tab.state().groups[0]?.reason?.includes("no key"),
    );
    expect((await taskOf(sent))?.status).toBe("ready");
    const save = (key: string) =>
      tab.act({
        type: "save-model-access",
        address: service.address,
        source: "key",
        key,
      });
    save("good");
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    expect(await editor.call("key", null)).toMatchObject({ key: "good" });

    editor.events.hear("settled", {
      aborted: false,
      text: "",
      error: "401",
      rejectedKey: "good",
    });
    await until("waits", () =>
      tab.state().instances.some((i) => i.status === "waiting"),
    );
    expect((await taskOf(sent))?.status).toBe("running");
    await expect(editor.call("key", null)).rejects.toThrow("rejected");
    save("better");
    await until("continues", () => editor.has("resume"));
    expect(await editor.call("key", null)).toMatchObject({ key: "better" });
    expect(instances).toHaveLength(1);
    const everything = JSON.stringify([tab.state(), seen]);
    expect(everything).not.toContain("good");
    expect(everything).not.toContain("better");
  });

  test("a task waits for a model that the access offers", async () => {
    const service = startService(["k"]);
    service.offer(["other/model"]);
    const { user, connect, comment, watch } = await setUpAgents();
    const tab = await watch();
    await comment("Shorten the goals");
    const { instance } = connect({}, (_setup, onChange) => {
      const access = createModelAccesses({
        store: memoryStore().store,
        suppliers: noSuppliers,
        onChange,
        log: () => {},
      });
      return {
        ...access,
        open: async (ids) => {
          await access.open(ids);
          await access.save({
            address: service.address,
            source: "key",
            key: "k",
          });
        },
      };
    });
    await until("says why", () =>
      tab.state().groups[0]?.reason?.includes("does not offer"),
    );
    // The external agent does not get it meanwhile.
    expect(await user.claimTasks.claimNext()).toBeNull();
    await user.manageRoles.savePersonalSettings("hyperagentic.editor", {
      model: "other/model",
    });
    const editor = await instance();
    expect(editor.setup.settings.model).toBe("other/model");
  });
});
