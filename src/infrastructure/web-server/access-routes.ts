/** The routes of the page "Keys and people", and those that confirm what an extension adds. */
import type { Context, Hono } from "hono";
import type {
  KeyEntry,
  NewPermissions,
  PersonEntry,
} from "../../application/access/index.ts";
import {
  entryOf,
  type InitiativeName,
  isAmong,
  isDistrusted,
  type KeyId,
  type KeyProblem,
  type Limits,
  localNameOf,
  type Registry,
  type Rights,
} from "../../model/index.ts";
import {
  ACCESS_PATH,
  type AccessOverview,
  blockSchema,
  changeKeySchema,
  changePersonSchema,
  confirmSchema,
  endKeysSchema,
  inviteSchema,
  type KeyActivityView,
  type KeyView,
  type LimitsView,
  makeKeySchema,
  makeLinkSchema,
  type NewKey,
  type NewLink,
  type RightsView,
  removeAdminSchema,
} from "../protocol/access.ts";
import { chooseSsoSchema } from "../protocol/sso.ts";
import type { UseCases } from "../shared/atelier.ts";
import type { Gate } from "./gate.ts";
import { needs } from "./needs.ts";
import { linkWith } from "./sign-in-links.ts";

const WHY_ENDED: Readonly<Record<KeyProblem, string>> = {
  "other-workspace": "Of another workspace",
  ended: "Ended",
  expired: "Too old",
  unused: "Not used for 30 days",
  "other-signing-key": "Ended by a new signing key",
};
const ENDED_BY = {
  person: "Ended by its person",
  admin: "Ended by an admin",
  logout: "Signed out",
  replaced: "Replaced by a new sign-in",
  "signing-key": "Ended by a new signing key",
} as const;

const whyEnded = ({ key, problem }: KeyEntry) =>
  problem === null
    ? {}
    : { ended: key.endedBy ? ENDED_BY[key.endedBy] : WHY_ENDED[problem] };

type Named = { readonly id: string; readonly local: InitiativeName };

/** Initiatives have an id that can change for people, and a name that stays in the registry. */
class InitiativeIds {
  readonly #all: readonly Named[];

  constructor(all: readonly Named[]) {
    this.#all = all;
  }

  view<L extends Limits>(limits: L): Omit<L, "initiatives"> & LimitsView {
    const { initiatives, ...rest } = limits;
    return {
      ...rest,
      ...(initiatives
        ? {
            // One that was deleted is not there to be shown.
            initiatives: this.#all
              .filter(({ local }) => isAmong(local, initiatives))
              .map(({ id }) => id),
          }
        : {}),
    };
  }

  read<L extends LimitsView>(limits: L): Omit<L, "initiatives"> & Limits {
    const { initiatives, ...rest } = limits;
    return {
      ...rest,
      ...(initiatives ? { initiatives: initiatives.map(this.#localOf) } : {}),
    };
  }

  readonly #localOf = (id: string): InitiativeName => {
    const found = this.#all.find((one) => one.id === id);
    if (!found) throw new Error(`There is no initiative "${id}".`);
    return found.local;
  };
}

export function addAccessRoutes(
  app: Hono,
  gate: Gate,
  { manageInitiatives }: UseCases,
  /** Somebody on another machine can use a link only there. */
  publicAddress: string | undefined,
): void {
  const { access } = gate;
  const { manageKeys, managePeople, confirmAdditions, useSso } = access;

  const by = (c: Context): KeyId => gate.callerOf(c).holder.key.id;
  const addressIn = (c: Context) => publicAddress ?? new URL(c.req.url).origin;
  const idsNow = async () =>
    new InitiativeIds(
      (await manageInitiatives.listInitiatives()).map((initiative) => ({
        id: initiative.id,
        local: localNameOf(initiative),
      })),
    );
  const limitsIn = async (limits: LimitsView | undefined) =>
    limits ? { limits: (await idsNow()).read(limits) } : {};
  const rightsIn = async (rights: RightsView): Promise<Rights> =>
    (await idsNow()).read(rights);

  app.get(ACCESS_PATH, needs("person"), async (c) => {
    const caller = gate.callerOf(c);
    const { person, key: ownKey, admin, rights } = caller.holder;
    const [registry, keys, links, initiatives] = await Promise.all([
      access.registry.read(),
      manageKeys.list(ownKey.id),
      manageKeys.listLinks(ownKey.id),
      manageInitiatives.listInitiatives(),
    ]);
    const ids = await idsNow();
    const people: readonly PersonEntry[] = admin
      ? await managePeople.list(ownKey.id)
      : [{ person, admin, rights }];
    const others = admin ? await managePeople.listOthers(ownKey.id) : [];
    c.header("Cache-Control", "no-store");
    return c.json({
      me: { id: person.id, isAdmin: admin },
      keys: keys.map((entry): KeyView => {
        const { key } = entry;
        return {
          id: key.id,
          name: key.name,
          kind: key.kind,
          person: key.person,
          ...(key.limits ? { limits: ids.view(key.limits) } : {}),
          isThis: key.id === ownKey.id,
          madeBy: makerOf(registry, key.madeBy),
          createdAt: key.createdAt,
          expiresAt: key.expiresAt,
          ...(key.lastUsedAt ? { lastUsedAt: key.lastUsedAt } : {}),
          ...whyEnded(entry),
          canEnd: !isDistrusted(key),
          addresses: key.addresses ?? [],
        };
      }),
      links,
      people: people.map((one) => ({
        id: one.person.id,
        name: one.person.name,
        isAdmin: one.admin,
        rights: rightsView(ids, one.rights),
        ...(one.sso ? { sso: one.sso } : {}),
        ...(one.isShutOut ? { isShutOut: true } : {}),
      })),
      ...(admin
        ? {
            sso: {
              chosen: await useSso.chosen(),
              available: useSso.available(),
            },
          }
        : {}),
      others: others.map(({ id, name }) => ({ id, name })),
      catalog: gate.catalogFor(caller),
      initiatives: initiatives.map(({ id, title }) => ({ id, title })),
    } satisfies AccessOverview);
  });

  // --- Keys and links ---

  app.post(`${ACCESS_PATH}/keys`, needs("person"), async (c) => {
    const { limits, ...wanted } = makeKeySchema.parse(await c.req.json());
    const { token, publicKey } = await manageKeys.make(by(c), {
      ...wanted,
      ...(await limitsIn(limits)),
    });
    c.header("Cache-Control", "no-store");
    return c.json({
      token,
      publicKey,
      address: addressIn(c),
    } satisfies NewKey);
  });
  app.patch(`${ACCESS_PATH}/keys/:id`, needs("person"), async (c) => {
    const { limits, ...change } = changeKeySchema.parse(await c.req.json());
    await manageKeys.change(by(c), c.req.param("id"), {
      ...change,
      ...(await limitsIn(limits)),
    });
    return c.json({ ok: true });
  });
  app.delete(`${ACCESS_PATH}/keys/:id`, needs("person"), async (c) => {
    await manageKeys.end(by(c), c.req.param("id"));
    return c.json({ ok: true });
  });
  app.get(`${ACCESS_PATH}/keys/:id/activity`, needs("person"), async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      (await access.readActivity.ofKey(
        by(c),
        c.req.param("id"),
      )) satisfies KeyActivityView,
    );
  });
  app.post(`${ACCESS_PATH}/end-keys`, needs("person"), async (c) => {
    await manageKeys.endAll(by(c), endKeysSchema.parse(await c.req.json()));
    return c.json({ ok: true });
  });

  app.post(`${ACCESS_PATH}/links`, needs("person"), async (c) => {
    const { limits, ...wanted } = makeLinkSchema.parse(await c.req.json());
    const code = await manageKeys.makeLink(by(c), {
      ...wanted,
      ...(await limitsIn(limits)),
    });
    c.header("Cache-Control", "no-store");
    return c.json({ link: linkWith(addressIn(c), code) } satisfies NewLink);
  });
  app.delete(`${ACCESS_PATH}/links/:id`, needs("person"), async (c) => {
    await manageKeys.endLink(by(c), c.req.param("id"));
    return c.json({ ok: true });
  });

  // --- People ---

  app.post(`${ACCESS_PATH}/people`, needs("admin"), async (c) => {
    const { who, rights } = inviteSchema.parse(await c.req.json());
    const code = await managePeople.invite(by(c), who, await rightsIn(rights));
    c.header("Cache-Control", "no-store");
    return c.json({ link: linkWith(addressIn(c), code) } satisfies NewLink);
  });
  // Everybody can change their own name. The use case refuses the rest.
  app.patch(`${ACCESS_PATH}/people/:id`, needs("person"), async (c) => {
    const id = c.req.param("id");
    const { name, rights } = changePersonSchema.parse(await c.req.json());
    if (rights) {
      await managePeople.setRights(by(c), id, await rightsIn(rights));
    }
    if (name !== undefined) await managePeople.rename(by(c), id, name);
    return c.json({ ok: true });
  });
  app.delete(`${ACCESS_PATH}/people/:id`, needs("admin"), async (c) => {
    await managePeople.remove(by(c), c.req.param("id"));
    return c.json({ ok: true });
  });
  app.put(`${ACCESS_PATH}/people/:id/block`, needs("admin"), async (c) => {
    const { block } = blockSchema.parse(await c.req.json());
    await managePeople.block(by(c), c.req.param("id"), block);
    return c.json({ ok: true });
  });
  app.put(`${ACCESS_PATH}/people/:id/admin`, needs("admin"), async (c) => {
    await managePeople.makeAdmin(by(c), c.req.param("id"));
    return c.json({ ok: true });
  });
  app.delete(`${ACCESS_PATH}/people/:id/admin`, needs("admin"), async (c) => {
    const { rights } = removeAdminSchema.parse(await c.req.json());
    await managePeople.removeAdmin(
      by(c),
      c.req.param("id"),
      await rightsIn(rights),
    );
    return c.json({ ok: true });
  });

  app.put(`${ACCESS_PATH}/sso`, needs("admin"), async (c) => {
    const { extension } = chooseSsoSchema.parse(await c.req.json());
    await useSso.choose(by(c), extension);
    return c.json({ ok: true });
  });

  app.post(`${ACCESS_PATH}/signing-key`, needs("admin"), async (c) => {
    await access.signingKey.replace(by(c));
    return c.json({ ok: true });
  });

  // --- What extensions add ---

  app.get(`${ACCESS_PATH}/new-permissions`, needs("admin"), async (c) =>
    c.json(
      (await confirmAdditions.look(by(c))) satisfies NewPermissions | null,
    ),
  );
  app.post(`${ACCESS_PATH}/new-permissions`, needs("admin"), async (c) => {
    const { version, leftOut } = confirmSchema.parse(await c.req.json());
    await confirmAdditions.confirm(by(c), version, leftOut);
    return c.json({ ok: true });
  });

  function makerOf(registry: Registry, madeBy: KeyId | "serve") {
    const maker = entryOf(registry.keys, madeBy)?.person;
    return maker ? (entryOf(registry.people, maker)?.name ?? null) : null;
  }
}

const rightsView = (
  ids: InitiativeIds,
  { endsAt, ...limits }: Rights,
): RightsView => ({ ...ids.view(limits), ...(endsAt ? { endsAt } : {}) });
