/** What several use cases of this area need from outside. */
import type {
  ActorId,
  ActorKind,
  AskSso,
  AuthProvider,
  InitiativeName,
  KeyId,
  PermissionCatalog,
  Registry,
  RoleLists,
  SetName,
  SigningKeySource,
  Time,
  WorkspaceKey,
} from "../../model/index.ts";

/** What somebody did, for the log of changes. */
export interface RegistryChange {
  /** Missing if Atelier did it, or somebody without a login. */
  readonly by?: KeyId;
  /** For a reader, such as `Ended the key "laptop"`. */
  readonly action: string;
  readonly workspace: WorkspaceKey;
}

/** What is saved, what the caller gets, and what the log says about it. */
export type RegistryResult<T> = readonly [
  Registry,
  T,
  (RegistryChange | undefined)?,
];

export interface KeyRegistry {
  read(): Promise<Registry>;
  /**
   * Holds a lock for the whole machine from reading until the result is saved, so that two web
   * apps cannot use one link twice, or bring back a key that ended. If it throws, nothing changes.
   */
  change<T>(
    apply: (
      current: Registry,
    ) => RegistryResult<T> | Promise<RegistryResult<T>>,
  ): Promise<T>;
}

/**
 * What a key says about itself. It holds no permissions, because those are looked up for each
 * request.
 */
export interface TokenClaims {
  readonly id: KeyId;
  readonly actorId: ActorId;
  readonly name: string;
  readonly kind: ActorKind;
  readonly createdAt: Time;
  readonly expiresAt: Time;
  /** Only of the kind `agent`. The registry does not list these tokens. */
  readonly role?: RoleClaims;
}

/** For which role, and for which initiative. It ends with the key of its controller. */
export interface RoleClaims {
  readonly id: string;
  readonly initiative: InitiativeName;
  readonly controllerKeyId: KeyId;
}

/** What a web app signs to show that it holds the signing key. */
export interface WebAppProof {
  /** The random text of the client that asks. */
  readonly nonce: string;
  readonly address: string;
  readonly workspace: WorkspaceKey;
}

/** The private half stays inside of it. */
export interface SigningKey {
  readonly source: SigningKeySource;
  readonly publicKey: string;
  signToken(claims: TokenClaims): string;
  /** Null unless this key signed it. Whether it has ended is for the registry to say. */
  readToken(token: string): TokenClaims | null;
  signProof(proof: WebAppProof): string;
}

/** The signing key that counts now. Another web app can have replaced it. */
export interface CurrentSigningKey {
  current(registry: Registry): Promise<SigningKey>;
}

/** The extensions that can sign people in, and what they need to know. */
export interface SsoExtensions {
  /** The ids of those that are loaded. */
  list(): readonly string[];
  find(id: string): AuthProvider | undefined;
  /** All initiatives, whoever asks: the id that people see, and the name that Atelier saves. */
  initiatives(): Promise<ReadonlyMap<string, InitiativeName>>;
}

/** What the extension that signs people in says about them. */
export interface SsoAnswers {
  /** The last answer, at once. Ask first with `refresh`. */
  readonly about: AskSso;
  refresh(registry: Registry, people: Iterable<ActorId>): Promise<void>;
}

/** The web app that this runs in. */
export interface Here {
  readonly workspace: WorkspaceKey;
  readonly now: () => Date;
  /** All that there are, also what no admin confirmed yet. `counting.ts` leaves that out. */
  readonly permissions: () => PermissionCatalog;
  /** Without it, no extension signs people in. */
  readonly sso?: SsoAnswers;
}

/** A built-in agent of an initiative, as its shared file and its Playbook describe it. */
export interface RoleHere {
  readonly id: string;
  readonly name: string;
  readonly lists: RoleLists;
  readonly startsWith: readonly SetName[];
  /** Then an admin has to confirm the sets that it starts with. */
  readonly fromExtension?: boolean;
}

/** The settings of roles, which are in files that people share through Git. */
export interface RoleFiles {
  /** Null if there is no such initiative or role. */
  find(initiative: InitiativeName, role: string): Promise<RoleHere | null>;
  /** The roles of all initiatives that exist. */
  all(): Promise<readonly InitiativeRoles[]>;
  /** Writes the lists into the shared file of a role. */
  save(
    initiative: InitiativeName,
    role: string,
    lists: RoleLists,
  ): Promise<void>;
}

export interface InitiativeRoles {
  readonly initiative: InitiativeName;
  readonly title: string;
  readonly roles: readonly (RoleHere & { readonly hasShell: boolean })[];
}
