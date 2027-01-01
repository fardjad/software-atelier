/**
 * Holds the access to models of one initiative. All agents share one, and an agent can have its
 * own. The key and its address are kept in the password store of the system. They never leave the
 * controller, except to the instance that needs the key for a request.
 */

import { z } from "zod";
import { renamedRoles, shortName } from "../../model/index.ts";
import {
  KeyExtensionWaitsError,
  type KeySuppliers,
  type SuppliedKey,
} from "../adapters/key-suppliers.ts";
import {
  MissingSecretStoreError,
  type SecretStore,
} from "../adapters/secret-store.ts";
import type { ModelAccess, ModelInfo, Retention } from "../protocol/agents.ts";
import { NO_ACCESS } from "../protocol/agents.ts";
import type { OfferedModel } from "../protocol/controller.ts";
import { getErrorMessage } from "../shared/errors.ts";
import { modelErrorKind } from "../shared/model-errors.ts";
import { KEY_VARIABLE } from "../shared/model-variables.ts";

const TIMEOUT_MS = 15_000;
/** A key of an extension is replaced this long before it expires. */
const EXPIRY_MARGIN_MS = 60_000;

const storedSchema = z.object({
  address: z.string(),
  source: z.string(),
  key: z.string().optional(),
});
type Stored = z.infer<typeof storedSchema>;

interface Access {
  stored: Stored;
  status: ModelAccess["status"];
  problem?: string;
  checkedAt: number;
  /** Set if its extension may not run now, so a change of the extensions can help. */
  waitsForExtension?: true;
  models: readonly OfferedModel[] | null;
  /** The keys that an extension supplied, by agent. */
  readonly supplied: Map<string, SuppliedKey>;
}

const SHARED = "";

export interface ModelAccesses {
  /** Reads what is saved, and checks it. */
  readonly open: (roleIds: readonly string[]) => Promise<void>;
  /** Call this when there can be other roles or extensions. It asks for nothing that works. */
  readonly refresh: (roleIds: readonly string[]) => Promise<void>;
  readonly save: (change: {
    readonly roleId?: string;
    readonly address: string;
    readonly source: string;
    readonly key?: string;
  }) => Promise<void>;
  readonly dropOwn: (roleId: string) => Promise<void>;
  readonly check: (roleId?: string) => Promise<void>;
  /** The key for the next request of an agent. Fails if it has no access. */
  readonly keyFor: (
    roleId: string,
  ) => Promise<{ readonly address: string; readonly key: string }>;
  /** Call this when a request failed because of the key. True if there is a new one. */
  readonly reject: (roleId: string, key: string) => Promise<boolean>;
  readonly modelsFor: (roleId: string) => readonly OfferedModel[] | null;
  /** Why an agent cannot reach the models. */
  readonly problem: (roleId: string) => string | undefined;
  readonly state: () => {
    readonly sharedAccess: ModelAccess;
    readonly ownAccess: Readonly<Record<string, ModelAccess>>;
    readonly keyExtensions: readonly string[];
    readonly models: readonly ModelInfo[];
  };
}

export function createModelAccesses(options: {
  /** Only has what belongs to this initiative. */
  readonly store: SecretStore;
  readonly suppliers: KeySuppliers;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly onChange: () => void;
  /** Must never get a key, or an error that could contain one. */
  readonly log: (text: string) => void;
}): ModelAccesses {
  const { store, suppliers, onChange, log } = options;
  const accesses = new Map<string, Access>();
  let hasStore = true;
  let opened = false;

  const nameOf = (id: string) => (id === SHARED ? "models" : `models/${id}`);
  const accessOf = (roleId: string) =>
    accesses.get(roleId) ?? accesses.get(SHARED);

  const add = (id: string, stored: Stored): Access => {
    const access: Access = {
      stored,
      status: stored.source === "key" && !stored.key ? "missing" : "unknown",
      checkedAt: 0,
      models: null,
      supplied: new Map(),
    };
    accesses.set(id, access);
    return access;
  };

  const fail = (
    access: Access,
    status: ModelAccess["status"],
    problem?: string,
  ) => {
    access.status = status;
    if (problem) access.problem = problem;
    else delete access.problem;
  };

  /** The key of an access for one agent, from the extension if it has one. */
  const currentKey = async (
    access: Access,
    roleId: string,
    rejected = false,
  ): Promise<string> => {
    const { source, key } = access.stored;
    if (source === "key") {
      if (!key) throw new Error("There is no key for the models.");
      return key;
    }
    const known = access.supplied.get(roleId);
    const expired =
      known?.expiresAt !== undefined &&
      known.expiresAt - EXPIRY_MARGIN_MS < Date.now();
    if (known && !rejected && !expired) return known.key;
    access.supplied.delete(roleId);
    let supplied: SuppliedKey;
    try {
      supplied = await suppliers.supply(source, { roleId, rejected });
    } catch (error) {
      if (error instanceof KeyExtensionWaitsError) {
        access.waitsForExtension = true;
        throw refuse(access, error.message);
      }
      // Its error can contain a login.
      throw refuse(access, `The extension "${source}" could not supply a key.`);
    }
    delete access.waitsForExtension;
    access.supplied.set(roleId, supplied);
    return supplied.key;
  };

  const refuse = (access: Access, problem: string) => {
    fail(access, "missing", problem);
    onChange();
    return new Error(problem);
  };

  const check = async (id: string) => {
    const access = accesses.get(id);
    if (!access) return;
    try {
      const key = await currentKey(access, id);
      const { address } = access.stored;
      const answer = await askForKey(address, key);
      if (accesses.get(id) !== access) return;
      if (answer.kind === "key") {
        fail(access, "rejected");
      } else if (answer.kind) {
        fail(access, "unknown", answer.problem);
      } else {
        access.models = answer.models;
        fail(access, "works");
      }
    } catch (error) {
      if (access.status === "works" || access.status === "unknown") {
        fail(
          access,
          "unknown",
          error instanceof TypeError || error instanceof DOMException
            ? "The service does not answer."
            : "The service could not be checked.",
        );
      }
    }
    access.checkedAt = Date.now();
    onChange();
  };

  const persist = async (id: string, access: Access) => {
    if (!hasStore) return;
    try {
      await store.set(nameOf(id), JSON.stringify(access.stored));
    } catch {
      log(
        "The access to the models could not be saved in the password store, so it is forgotten when the controller stops.",
      );
    }
  };

  /** Moves the keys from before roles had namespaces, which only Atelier can reach. */
  const moveOldNames = async (roleIds: readonly string[]) => {
    const olds = [...new Set(roleIds.map(shortName))];
    for (const { from, to } of renamedRoles(roleIds, olds)) {
      const old = await store.get(nameOf(from));
      if (old === null) continue;
      if ((await store.get(nameOf(to))) === null) {
        await store.set(nameOf(to), old);
      }
      await store.delete(nameOf(from));
    }
  };

  const read = async (id: string): Promise<Stored | null> => {
    const text = await store.get(nameOf(id));
    if (!text) return null;
    try {
      return storedSchema.parse(JSON.parse(text));
    } catch {
      log("A saved access to the models is not readable, so it is ignored.");
      return null;
    }
  };

  /** The roles that were looked for. One of an extension can come later. */
  const looked = new Set<string>();

  /** Reads the access that roles have for themselves. Returns the roles that have one. */
  const openOwn = async (
    roleIds: readonly string[],
  ): Promise<readonly string[]> => {
    const next = roleIds.filter((id) => !looked.has(id));
    if (!hasStore || next.length === 0) return [];
    for (const id of next) looked.add(id);
    await moveOldNames(roleIds).catch(() =>
      log(
        "A model key that a role has for itself could not get the new name of the role. Enter it again if it is missing.",
      ),
    );
    const found: string[] = [];
    for (const id of next) {
      // Somebody may have entered one in the meantime.
      const own = accesses.has(id) ? null : await read(id);
      if (!own) continue;
      add(id, own);
      found.push(id);
    }
    return found;
  };

  const seen = ({
    stored,
    status,
    checkedAt,
    problem,
  }: Access): ModelAccess => ({
    address: stored.address,
    source: stored.source,
    hasKey: stored.key !== undefined,
    status,
    checkedAt,
    ...(problem ? { problem } : {}),
  });

  return {
    open: async (roleIds) => {
      try {
        const shared = await read(SHARED);
        if (shared) add(SHARED, shared);
      } catch (err) {
        hasStore = false;
        if (!(err instanceof MissingSecretStoreError)) {
          // Somebody else could have set the variable, so it does not count then.
          log(
            `${getErrorMessage(err)} What you enter in the browser is forgotten when the controller stops.`,
          );
          await openOwn(roleIds);
          opened = true;
          onChange();
          return;
        }
        const [first = "", second] = (options.env?.[KEY_VARIABLE] ?? "")
          .trim()
          .split(/\s+/);
        const key = second ?? first;
        log(
          `This machine has no password store. ${key ? `The key comes from ${KEY_VARIABLE}` : `Set ${KEY_VARIABLE} before you start the controller`}, and what you enter in the browser is forgotten when the controller stops.`,
        );
        if (key) {
          add(SHARED, {
            address: second ? first : NO_ACCESS.address,
            source: "key",
            key,
          });
        }
      }
      await openOwn(roleIds);
      opened = true;
      onChange();
      await Promise.all([...accesses.keys()].map(check));
    },

    refresh: async (roleIds) => {
      if (!opened) return;
      const known = new Set(accesses.keys());
      const added = await openOwn(roleIds);
      const waiting = [...known].filter(
        (id) => accesses.get(id)?.waitsForExtension,
      );
      if (added.length > 0) onChange();
      await Promise.all([...added, ...waiting].map(check));
    },

    save: async ({ roleId = SHARED, address, source, key }) => {
      const before = accesses.get(roleId)?.stored;
      if (source !== "key" && !suppliers.names().includes(source)) {
        throw new Error(`There is no extension "${source}".`);
      }
      // A saved key never goes to another address. Somebody has to enter it again.
      const kept = before?.address === address ? before.key : undefined;
      const access = add(roleId, {
        address,
        source,
        ...(source === "key"
          ? (key ?? kept)
            ? { key: key ?? kept }
            : {}
          : {}),
      });
      onChange();
      await persist(roleId, access);
      await check(roleId);
    },

    dropOwn: async (roleId) => {
      if (!accesses.delete(roleId)) return;
      if (hasStore) await store.delete(nameOf(roleId));
      onChange();
    },

    check: (roleId = SHARED) => check(roleId),

    keyFor: async (roleId) => {
      const access = accessOf(roleId);
      if (!access) throw new Error("There is no key for the models.");
      if (access.status === "rejected") {
        throw new Error("The key for the models was rejected.");
      }
      const key = await currentKey(access, roleId);
      return { address: access.stored.address, key };
    },

    reject: async (roleId, key) => {
      const access = accessOf(roleId);
      if (!access) return false;
      if (access.stored.source === "key") {
        // Somebody may have entered a new one in the meantime.
        if (access.stored.key !== key) return access.status !== "rejected";
        fail(access, "rejected");
        access.checkedAt = Date.now();
        onChange();
        return false;
      }
      if (access.supplied.get(roleId)?.key !== key) return true;
      try {
        const next = await currentKey(access, roleId, true);
        if (next !== key) return true;
        fail(access, "rejected");
      } catch {
        // The access says why.
      }
      onChange();
      return false;
    },

    modelsFor: (roleId) => accessOf(roleId)?.models ?? null,

    problem: (roleId) => {
      const access = accessOf(roleId);
      // Until then, nobody knows whether the service offers the model of the agent.
      if (!opened || (access?.status === "unknown" && !access.checkedAt)) {
        return "The access to the models is being checked";
      }
      if (!access || access.status === "missing") {
        return access?.problem ?? "There is no key for the models yet";
      }
      return access.status === "rejected"
        ? "The key for the models was rejected"
        : undefined;
    },

    state: () => {
      const shared = accesses.get(SHARED);
      const models = new Map<string, ModelInfo>();
      for (const { models: offered } of accesses.values()) {
        for (const m of offered ?? []) models.set(m.id, describe(m));
      }
      return {
        sharedAccess: shared ? seen(shared) : NO_ACCESS,
        ownAccess: Object.fromEntries(
          [...accesses]
            .filter(([id]) => id !== SHARED)
            .map(([id, access]) => [id, seen(access)]),
        ),
        keyExtensions: suppliers.names(),
        models: [...models.values()].sort((a, b) => a.id.localeCompare(b.id)),
      };
    },
  };
}

function describe({ id, price, scores, retention }: OfferedModel): ModelInfo {
  const prices = (p: { readonly input: number; readonly output: number }) =>
    `$${round(p.input)} in and $${round(p.output)} out`;
  const brief = [
    ...(price ? [`$${round(price.input)} / $${round(price.output)}`] : []),
    ...(scores?.intelligence === undefined
      ? []
      : [`score ${round(scores.intelligence)}`]),
  ].join(", ");
  const largePrice = (price?.tiers ?? [])
    .map(
      (t) =>
        `${prices(t)} above ${t.inputTokensAbove.toLocaleString("en")} tokens`,
    )
    .join(", ");
  return {
    id,
    price: price ? `${prices(price)}, per million tokens` : "unknown",
    brief,
    ...(largePrice ? { largePrice } : {}),
    ...(scores ? { scores } : {}),
    ...(retention ? { retention } : {}),
  };
}
const round = (n: number) => Number(n.toFixed(3));

// --- The service ---

const priceSchema = z.coerce.number().min(0).optional().catch(undefined);
const modelSchema = z.object({
  id: z.string(),
  name: z.string().optional().catch(undefined),
  context_length: z.number().nullish().catch(undefined),
  pricing: z
    .object({
      prompt: priceSchema,
      completion: priceSchema,
      input_cache_read: priceSchema,
      input_cache_write: priceSchema,
      overrides: z
        .array(
          z.object({
            min_prompt_tokens: z.number().optional(),
            // Such a price only counts at some times of the day.
            utc_start: z.unknown().optional(),
            prompt: priceSchema,
            completion: priceSchema,
            input_cache_read: priceSchema,
            input_cache_write: priceSchema,
          }),
        )
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
  benchmarks: z
    .object({
      artificial_analysis: z
        .object({
          intelligence_index: z.number().nullish(),
          coding_agent_index: z.number().nullish(),
        })
        .nullish(),
    })
    .nullish()
    .catch(undefined),
  top_provider: z
    .object({
      context_length: z.number().nullish(),
      max_completion_tokens: z.number().nullish(),
    })
    .nullish()
    .catch(undefined),
  supported_parameters: z.array(z.string()).optional().catch(undefined),
  architecture: z
    .object({
      input_modalities: z.array(z.string()).optional(),
      output_modalities: z.array(z.string()).optional(),
    })
    .nullish()
    .catch(undefined),
});

const MILLION = 1_000_000;
const DEFAULT_CONTEXT = 128_000;
const DEFAULT_OUTPUT = 16_384;

function toOffered(data: unknown): OfferedModel | null {
  const parsed = modelSchema.safeParse(data);
  if (!parsed.success) return null;
  const m = parsed.data;
  const can = m.supported_parameters;
  const makes = m.architecture?.output_modalities;
  // An agent cannot work without tools or text.
  if ((can && !can.includes("tools")) || (makes && !makes.includes("text"))) {
    return null;
  }
  const { prompt, completion, input_cache_read, input_cache_write } =
    m.pricing ?? {};
  const tiers = (m.pricing?.overrides ?? []).flatMap((o) =>
    o.min_prompt_tokens === undefined ||
    o.utc_start != null ||
    o.prompt === undefined ||
    o.completion === undefined
      ? []
      : [
          {
            inputTokensAbove: o.min_prompt_tokens,
            input: o.prompt * MILLION,
            output: o.completion * MILLION,
            cacheRead: (o.input_cache_read ?? o.prompt) * MILLION,
            cacheWrite: (o.input_cache_write ?? o.prompt) * MILLION,
          },
        ],
  );
  const { intelligence_index: intelligence, coding_agent_index: coding } =
    m.benchmarks?.artificial_analysis ?? {};
  return {
    id: m.id,
    name: m.name ?? m.id,
    contextWindow:
      m.top_provider?.context_length || m.context_length || DEFAULT_CONTEXT,
    maxTokens: m.top_provider?.max_completion_tokens || DEFAULT_OUTPUT,
    thinking: can?.includes("reasoning") ?? false,
    images: m.architecture?.input_modalities?.includes("image") ?? false,
    price:
      prompt === undefined || completion === undefined
        ? null
        : {
            input: prompt * MILLION,
            output: completion * MILLION,
            cacheRead: (input_cache_read ?? prompt) * MILLION,
            cacheWrite: (input_cache_write ?? prompt) * MILLION,
            ...(tiers.length > 0 ? { tiers } : {}),
          },
    ...(intelligence != null || coding != null
      ? {
          scores: {
            ...(intelligence != null ? { intelligence } : {}),
            ...(coding != null ? { coding } : {}),
          },
        }
      : {}),
  };
}

const HOUR_MS = 60 * 60_000;
const retentions = new Map<
  string,
  {
    readonly at: number;
    readonly found: Promise<Map<string, Retention> | null>;
  }
>();

/** Which models OpenRouter offers without keeping prompts. The list is public. */
function retentionAt(address: string): Promise<Map<string, Retention> | null> {
  const { hostname } = new URL(address);
  if (hostname !== "openrouter.ai" && !hostname.endsWith(".openrouter.ai")) {
    return Promise.resolve(null);
  }
  const known = retentions.get(hostname);
  if (known && Date.now() - known.at < HOUR_MS) return known.found;
  const found = fetch(`https://${hostname}/api/v1/endpoints/zdr`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
    .then(async (res) => (res.ok ? readRetention(await res.json()) : null))
    .catch(() => null);
  retentions.set(hostname, { at: Date.now(), found });
  void found.then((list) => {
    if (!list) retentions.delete(hostname);
  });
  return found;
}

export function readRetention(answer: unknown): Map<string, Retention> {
  const { data } = z
    .object({
      data: z.array(
        z.object({
          model_id: z.string(),
          safety_retention: z.boolean().nullish(),
        }),
      ),
    })
    .parse(answer);
  const list = new Map<string, Retention>();
  for (const { model_id: id, safety_retention: flagged } of data) {
    if (!flagged) list.set(id, "none");
    else if (!list.has(id)) list.set(id, "flagged");
  }
  return list;
}

const listSchema = z.object({ data: z.array(z.unknown()) });

/** OpenRouter only says the scores in the list of all models, which needs no key. */
async function publicScores(
  address: string,
): Promise<ReadonlyMap<string, OfferedModel["scores"]>> {
  try {
    const list = await fetch(`${address.replace(/\/+$/, "")}/models`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!list.ok) return new Map();
    return new Map(
      listSchema
        .parse(await list.json())
        .data.map(toOffered)
        .flatMap((m) => (m?.scores ? [[m.id, m.scores] as const] : [])),
    );
  } catch {
    // The models work without them.
    return new Map();
  }
}

/** Asks the service whether it knows this key, and which models it offers for it. */
async function askForKey(
  address: string,
  key: string,
): Promise<
  | { readonly kind: null; readonly models: readonly OfferedModel[] }
  | {
      readonly kind: "key" | "budget" | "model" | "other";
      readonly problem: string;
    }
> {
  const get = async (path: string) =>
    fetch(`${address.replace(/\/+$/, "")}${path}`, {
      headers: { accept: "application/json", authorization: `Bearer ${key}` },
      // The key must not follow a redirect to another address.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  // The list of all models is public, so it says nothing about the key.
  const own = await get("/key");
  if (!own.ok && own.status !== 404) {
    const kind = modelErrorKind(own.status, await own.text());
    return {
      kind: kind === "budget" ? "budget" : own.status === 401 ? "key" : "other",
      problem:
        kind === "budget"
          ? "The budget of the key is used up."
          : `The service answered with the code ${own.status}.`,
    };
  }
  await own.body?.cancel();
  let list = await get("/models/user");
  if (!list.ok) {
    await list.body?.cancel();
    list = await get("/models");
  }
  if (!list.ok) {
    await list.body?.cancel();
    return {
      kind: list.status === 401 ? "key" : "other",
      problem: `The service answered with the code ${list.status}.`,
    };
  }
  const { data } = listSchema.parse(await list.json());
  const models = data.map(toOffered).filter((m) => m !== null);
  const [retention, scores] = await Promise.all([
    retentionAt(address),
    models.some((m) => m.scores) ? null : publicScores(address),
  ]);
  return {
    kind: null,
    models: models.map((m) => {
      const found = m.scores ?? scores?.get(m.id);
      return {
        ...m,
        ...(found ? { scores: found } : {}),
        ...(retention ? { retention: retention.get(m.id) ?? "kept" } : {}),
      };
    }),
  };
}
