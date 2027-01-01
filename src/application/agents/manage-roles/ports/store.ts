import type {
  Initiative,
  PersonalSettings,
  SavedRoleSettings,
} from "../../../../model/index.ts";
import type { KnownTools } from "../agent-tools.ts";

export interface RoleStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  readTogether<T>(fn: () => Promise<T>): Promise<T>;
  getInitiative(): Promise<Initiative>;
  getSharedRoleSettings(): Promise<Readonly<Record<string, SavedRoleSettings>>>;
  saveSharedRoleSettings(
    roleId: string,
    settings: SavedRoleSettings,
  ): Promise<void>;
  getPersonalRoleSettings(): Promise<
    Readonly<Record<string, PersonalSettings>>
  >;
  savePersonalRoleSettings(
    roleId: string,
    settings: PersonalSettings,
  ): Promise<void>;
  /** Moves the settings to another role. What that one has already wins. */
  renamePersonalRoleSettings(from: string, to: string): Promise<void>;
  getKnownTools(): Promise<KnownTools>;
  saveKnownTools(known: KnownTools): Promise<void>;
}
