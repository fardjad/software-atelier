/** The interface of the access area. Other areas import only this. */
export {
  ApproveExtensions,
  type ExtensionApproval,
} from "./approve-extensions/approve-extensions.ts";
export { AskSso } from "./ask-sso/ask-sso.ts";
export {
  Authorize,
  type Caller,
  NoAnswerError,
} from "./authorize/authorize.ts";
export { AccessDeniedError } from "./callers.ts";
export {
  ChangeSigningKey,
  SigningKeyChangedError,
} from "./change-signing-key/change-signing-key.ts";
export { CheckActors } from "./check-actors/check-actors.ts";
export {
  ConfirmAdditions,
  type Gainer,
  type LeftOut,
  type NewPermission,
  type NewPermissions,
} from "./confirm-additions/confirm-additions.ts";
export {
  type KeyEntry,
  ManageKeys,
  type OpenLink,
} from "./manage-keys/manage-keys.ts";
export {
  ManagePeople,
  type PersonEntry,
} from "./manage-people/manage-people.ts";
export type { IssuedKey } from "./new-key.ts";
export type {
  CurrentSigningKey,
  Here,
  InitiativeRoles,
  KeyRegistry,
  RegistryChange,
  RegistryResult,
  RoleFiles,
  RoleHere,
  SigningKey,
  SsoExtensions,
  TokenClaims,
  WebAppProof,
} from "./ports.ts";
export { ProveWebApp } from "./prove-web-app/prove-web-app.ts";
export {
  type KeyActivity,
  ReadActivity,
} from "./read-activity/read-activity.ts";
export {
  AccessRequestError,
  RequestAccess,
  type WaitingAccess,
} from "./request-access/request-access.ts";
export { LinkError, type LinkPreview, SignIn } from "./sign-in/sign-in.ts";
export {
  type ShellBlock,
  SpeakForRoles,
} from "./speak-for-roles/speak-for-roles.ts";
export { TrustProject } from "./trust-project/trust-project.ts";
export {
  type SsoChoice,
  SsoError,
  type SsoProblem,
  UseSso,
} from "./use-sso/use-sso.ts";
