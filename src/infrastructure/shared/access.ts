/** Connects the use cases for people and keys to the files and the password store. */
import {
  AskSso,
  Authorize,
  ChangeSigningKey,
  CheckActors,
  ConfirmAdditions,
  type Here,
  ManageKeys,
  ManagePeople,
  ProveWebApp,
  ReadActivity,
  RequestAccess,
  type RoleFiles,
  SignIn,
  SpeakForRoles,
  type SsoExtensions,
  TrustProject,
  UseSso,
} from "../../application/access/index.ts";
import { accountConfigFolder } from "../adapters/access/config-folder.ts";
import { RegistryFile } from "../adapters/access/registry-file.ts";
import { SigningKeyInStore } from "../adapters/access/signing-key-store.ts";
import { ensureWorkspaceKey } from "../adapters/access/workspace-id.ts";
import { accessActivity, workspaceActivity } from "../adapters/activity-log.ts";
import {
  isInTerminal,
  type SecretStore,
  systemSecretStore,
} from "../adapters/secret-store.ts";
import type { Account } from "./machine.ts";

const NO_EXTENSIONS: SsoExtensions = {
  list: () => [],
  find: () => undefined,
  initiatives: async () => new Map(),
};

export function createAccess(
  options: Omit<Here, "now" | "sso"> & {
    readonly configFolder: string;
    readonly disk?: Account["disk"];
    /** The `.atelier` folder, which has the log of what was changed there. */
    readonly workspaceDir: string;
    readonly secrets: SecretStore;
    /** The built-in agents of an initiative, with what their files say. */
    readonly roles: RoleFiles;
    /** What `ATELIER_SIGNING_KEY` has, unless a test says something else. */
    readonly signingKeyVariable?: string;
    readonly now?: () => Date;
    /** The extensions that can sign people in. Without it, there are none. */
    readonly ssoExtensions?: SsoExtensions | undefined;
    /** How long an answer of theirs counts. Only a test says something else. */
    readonly ssoLastsMs?: number | undefined;
  },
) {
  const { workspace, permissions, now = () => new Date() } = options;
  const extensions = options.ssoExtensions ?? NO_EXTENSIONS;
  const sso = new AskSso(
    { extensions },
    { workspace, now, lastsMs: options.ssoLastsMs },
  );
  const here: Here = { workspace, permissions, now, sso };
  const registry = new RegistryFile(options.configFolder, options.disk);
  const signing = new ChangeSigningKey(
    {
      registry,
      store: new SigningKeyInStore(options.secrets, options.signingKeyVariable),
    },
    here,
  );
  const ports = { registry, signing };
  const { roles } = options;
  const speakForRoles = new SpeakForRoles({ ...ports, roles }, here);
  return {
    workspace,
    registry,
    signingKey: signing,
    authorize: new Authorize({ ...ports, roles: speakForRoles }, here),
    speakForRoles,
    checkActors: new CheckActors({ registry, roles: speakForRoles }, here),
    confirmAdditions: new ConfirmAdditions({ registry, roles }, here),
    trustProject: new TrustProject({ registry }, here),
    signIn: new SignIn(ports, here),
    requestAccess: new RequestAccess(ports, here),
    manageKeys: new ManageKeys(ports, here),
    managePeople: new ManagePeople(ports, here),
    readActivity: new ReadActivity(
      {
        registry,
        logs: [
          accessActivity(options.configFolder, options.disk),
          workspaceActivity(options.workspaceDir, options.disk),
        ],
      },
      here,
    ),
    useSso: new UseSso({ registry, extensions, ask: sso }, here),
    proveWebApp: new ProveWebApp(ports, here),
  };
}

/** Where a program keeps people and keys: in your account, or in the folder of a trial. */
export function accountPlace(machine?: Account): Account {
  const configFolder = machine?.configFolder ?? accountConfigFolder();
  if (!configFolder) {
    throw new Error(
      "The system knows no home folder of your user, so Atelier has no place for who may do what and which extensions you allowed. Run it as a user with an account. In CI, use `atelier serve --export <dir>`.",
    );
  }
  return {
    configFolder,
    disk: machine?.disk,
    build: machine?.build,
    clientDir: machine?.clientDir,
    secrets:
      machine?.secrets ?? systemSecretStore({ inTerminal: isInTerminal() }),
  };
}

/** `createAccess` for a web app that starts, which needs the signing key from then on. */
export async function openAccess(
  options: Omit<
    Parameters<typeof createAccess>[0],
    "workspace" | "signingKeyVariable" | "now"
  >,
  /** Whether you said that all keys may end because the signing key changed. */
  acceptNewSigningKey = false,
): Promise<Access> {
  const workspace = await ensureWorkspaceKey(
    options.workspaceDir,
    options.disk,
  );
  const access = createAccess({ ...options, workspace });
  await access.signingKey.open({ accept: acceptNewSigningKey });
  return access;
}

export type Access = ReturnType<typeof createAccess>;
