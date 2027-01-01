/**
 * What the page "Keys and people", and the settings of roles, say to the web app. An unknown field
 * is refused, because whoever misspells a limit would believe that it is there.
 */
import { z } from "zod";
import type {
  ActivityEntry,
  Lists,
  PermissionCatalog,
  Time,
} from "../../model/index.ts";
import type { SsoView } from "./sso.ts";

/** `GET` gives an `AccessOverview`. The other paths are below it. */
export const ACCESS_PATH = "/api/access";
/** The page itself. */
export const ACCESS_PAGE = "/keys-and-people";

export const listsSchema = z.strictObject({
  allow: z.union([
    z.literal("everything"),
    z
      .array(
        z.union([
          z.strictObject({ set: z.string().max(200) }),
          z.strictObject({ permission: z.string().max(200) }),
        ]),
      )
      .max(1000)
      .readonly(),
  ]),
  block: z.array(z.string().max(200)).max(1000).readonly(),
}) satisfies z.ZodType<Lists>;

/** Initiatives have the id here that people see. Atelier saves another name, which stays. */
export const limitsSchema = z.strictObject({
  lists: listsSchema,
  /** Without it, all initiatives, also later ones. */
  initiatives: z.array(z.string()).readonly().exactOptional(),
});
export type LimitsView = z.infer<typeof limitsSchema>;

export const rightsSchema = limitsSchema.extend({
  endsAt: z.string().exactOptional(),
});
export type RightsView = z.infer<typeof rightsSchema>;

const nameSchema = z.string().max(200);
const personSchema = z.string().max(100);

export const makeKeySchema = z.strictObject({
  kind: z.enum(["cli", "client", "controller"]),
  name: nameSchema,
  /** For somebody else, which only an admin can do. */
  person: personSchema.exactOptional(),
  limits: limitsSchema.exactOptional(),
  expiresAt: z.string().exactOptional(),
});
export type MakeKey = z.infer<typeof makeKeySchema>;

export const makeLinkSchema = z.strictObject({
  person: personSchema.exactOptional(),
  limits: limitsSchema.exactOptional(),
  keyExpiresAt: z.string().exactOptional(),
});
export type MakeLink = z.infer<typeof makeLinkSchema>;

export const changeKeySchema = z.strictObject({
  name: nameSchema.exactOptional(),
  limits: limitsSchema.exactOptional(),
});
export type ChangeKey = z.infer<typeof changeKeySchema>;

export const endKeysSchema = z.strictObject({
  person: personSchema.exactOptional(),
  exceptThis: z.boolean().exactOptional(),
});

export const inviteSchema = z.strictObject({
  /** A new person, or one whom this machine knows from another workspace. */
  who: z.union([
    z.strictObject({ name: nameSchema }),
    z.strictObject({ person: personSchema }),
  ]),
  rights: rightsSchema,
});
export type Invite = z.infer<typeof inviteSchema>;

export const changePersonSchema = z.strictObject({
  name: nameSchema.exactOptional(),
  rights: rightsSchema.exactOptional(),
});
export type ChangePerson = z.infer<typeof changePersonSchema>;

export const blockSchema = z.strictObject({ block: listsSchema.shape.block });

export const removeAdminSchema = z.strictObject({ rights: rightsSchema });

export const roleListsChangeSchema = z.strictObject({
  /** What was shown, because the file can have changed since then. */
  seen: listsSchema,
  /** Null goes back to what the Playbook names. */
  next: listsSchema.nullable(),
});

export const confirmSchema = z.strictObject({
  version: z.string(),
  leftOut: z
    .array(z.strictObject({ permission: z.string(), ref: z.string() }))
    .max(10_000),
});

/** What is shown once, because Atelier does not keep it. */
export interface NewKey {
  readonly token: string;
  readonly publicKey: string;
  /** The address of the web app, for the CLI. */
  readonly address: string;
}
export interface NewLink {
  readonly link: string;
}

export interface KeyView {
  readonly id: string;
  readonly name: string;
  readonly kind: "user" | "cli" | "client" | "controller";
  readonly person: string;
  /** Missing for a controller, whose rights are fixed. */
  readonly limits?: LimitsView;
  /** Whether it is the key of the browser that asks. */
  readonly isThis: boolean;
  /** Who made it. Null for one from a link that `serve` made. */
  readonly madeBy: string | null;
  readonly createdAt: Time;
  readonly expiresAt: Time;
  readonly lastUsedAt?: Time;
  /** Why it does not work any more. */
  readonly ended?: string;
  /** Also one that ran out, so that the work that it sent waits. */
  readonly canEnd: boolean;
  readonly addresses: readonly string[];
}

/** What was done with a key, the newest first. */
export interface KeyActivityView {
  readonly entries: readonly ActivityEntry[];
  /** How many there are, also if not all are in `entries`. */
  readonly count: number;
}

/** Somebody who has the web app open now. */
export interface PersonHere {
  readonly id: string;
  readonly name: string;
}

export interface PersonView {
  readonly id: string;
  readonly name: string;
  readonly isAdmin: boolean;
  readonly rights: RightsView;
  /** Set if the extension that signs people in says what they may do. */
  readonly sso?: {
    /** What an admin turned off for them. */
    readonly block: readonly string[];
    readonly access: "works" | "refused" | "no-answer";
  };
  /** They had access before an extension signed people in, and have none while it does. */
  readonly isShutOut?: boolean;
}

export interface OpenLinkView {
  readonly id: string;
  readonly person: string;
  readonly isInvitation: boolean;
  readonly madeBy: string | null;
  readonly expiresAt: Time;
}

export interface AccessOverview {
  readonly me: { readonly id: string; readonly isAdmin: boolean };
  /** Your own, and for an admin those of everybody. */
  readonly keys: readonly KeyView[];
  readonly links: readonly OpenLinkView[];
  /** Everybody with access. Only an admin gets others than themselves. */
  readonly people: readonly PersonView[];
  /** Whom this machine knows from other workspaces. */
  readonly others: readonly { readonly id: string; readonly name: string }[];
  readonly catalog: PermissionCatalog;
  /** Only for an admin. */
  readonly sso?: {
    readonly chosen: SsoView | null;
    readonly available: readonly SsoView[];
  };
  readonly initiatives: readonly {
    readonly id: string;
    readonly title: string;
  }[];
}
