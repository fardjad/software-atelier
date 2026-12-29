import type {
  Initiative,
  PersonalSettings,
  RoleSettings,
} from "../../../../model/index.ts";
import type { KnownTools } from "../agent-tools.ts";

export interface RoleStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  readTogether<T>(fn: () => Promise<T>): Promise<T>;
  getInitiative(): Promise<Initiative>;
  getSharedRoleSettings(): Promise<
    Readonly<Record<string, Partial<RoleSettings>>>
  >;
  saveSharedRoleSettings(
    roleId: string,
    settings: Partial<RoleSettings>,
  ): Promise<void>;
  getPersonalRoleSettings(): Promise<
    Readonly<Record<string, PersonalSettings>>
  >;
  savePersonalRoleSettings(
    roleId: string,
    settings: PersonalSettings,
  ): Promise<void>;
  getKnownTools(): Promise<KnownTools>;
  saveKnownTools(known: KnownTools): Promise<void>;
}
