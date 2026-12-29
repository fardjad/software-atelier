/** The built-in agents, their settings, and the tools that they may use. */
import {
  type EffectiveSettings,
  effectiveSettings,
  type PersonalSettings,
  type RoleCatalog,
  type RoleSettings,
} from "../../../model/index.ts";
import type { KnownTools, ToolSettings } from "./agent-tools.ts";
import type { RoleHost } from "./ports/host.ts";
import type { RoleStore } from "./ports/store.ts";
import { personalSettingsSchema, roleSettingsSchema } from "./role-settings.ts";

export class ManageRoles {
  readonly #store: RoleStore;
  readonly #host: RoleHost;

  constructor(ports: { readonly store: RoleStore; readonly host: RoleHost }) {
    this.#store = ports.store;
    this.#host = ports.host;
  }

  /** The settings of every role, with your own choices and where each value comes from. */
  listRoleSettings(): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#store.readTogether(() => this.#roleSettings());
  }

  async #roleSettings(): Promise<Readonly<Record<string, EffectiveSettings>>> {
    const { roles } = await this.listRoles();
    const [shared, personal] = await Promise.all([
      this.#store.getSharedRoleSettings(),
      this.#store.getPersonalRoleSettings(),
    ]);
    return Object.fromEntries(
      roles.map((role) => [
        role.id,
        effectiveSettings(role, shared[role.id], personal[role.id]),
      ]),
    );
  }

  /** Changes what everyone gets for some roles, or nothing if `change` throws for one. */
  async changeSharedSettings(
    roleIds: readonly string[],
    change: (settings: RoleSettings) => Partial<RoleSettings>,
  ): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#host.change(async () => {
      const all = await this.listRoleSettings();
      const next = roleIds.map((id) => {
        const own = all[id];
        if (!own) throw new Error(`There is no role "${id}".`);
        const merged = roleSettingsSchema.parse({
          ...own.shared,
          ...change(own.shared),
        });
        if (merged.min > merged.max) {
          throw new Error("The minimum of instances is above the maximum.");
        }
        // Values that nobody changed stay unset, so a later version can change their default.
        const changed = Object.entries(merged).filter(
          ([key, value]) =>
            !Bun.deepEquals(value, own.shared[key as keyof RoleSettings]),
        );
        return { id, changed: Object.fromEntries(changed) };
      });
      const saved = await this.#store.getSharedRoleSettings();
      for (const { id, changed } of next) {
        if (Object.keys(changed).length === 0) continue;
        await this.#store.saveSharedRoleSettings(id, {
          ...saved[id],
          ...changed,
        });
      }
      this.#host.notify("role-settings-updated");
      return this.listRoleSettings();
    });
  }

  /**
   * Changes what some roles may use, or nothing if `change` throws for one. Skills and MCP
   * servers are for everyone, and extensions of Pi only for you.
   */
  async changeRoleTools(
    roleIds: readonly string[],
    change: (tools: ToolSettings) => ToolSettings,
  ): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#host.change(async () => {
      const all = await this.listRoleSettings();
      const next = roleIds.map((id) => {
        const own = all[id];
        if (!own) throw new Error(`There is no role "${id}".`);
        const { skillsOff, mcpTools } = own.shared;
        const { extensionsOn } = own.settings;
        return {
          id,
          own,
          tools: change({ skillsOff, mcpTools, extensionsOn }),
        };
      });
      const saved = await this.#store.getSharedRoleSettings();
      for (const { id, own, tools } of next) {
        const { extensionsOn, ...shared } = tools;
        const changed = Object.entries(shared).filter(
          ([key, value]) =>
            !Bun.deepEquals(value, own.shared[key as keyof typeof shared]),
        );
        if (changed.length > 0) {
          await this.#store.saveSharedRoleSettings(id, {
            ...saved[id],
            ...Object.fromEntries(changed),
          });
        }
        if (!Bun.deepEquals(extensionsOn, own.settings.extensionsOn)) {
          const { extensionsOn: _before, ...personal } = own.personal;
          await this.#store.savePersonalRoleSettings(id, {
            ...personal,
            ...(extensionsOn.length > 0 ? { extensionsOn } : {}),
          });
        }
      }
      this.#host.notify("role-settings-updated");
      return this.listRoleSettings();
    });
  }

  /** Saves your own settings. A missing model or thinking level means the shared one. */
  async savePersonalSettings(
    roleId: string,
    settings: PersonalSettings,
  ): Promise<void> {
    await this.#host.change(async () => {
      if (!(await this.listRoleSettings())[roleId]) {
        throw new Error(`There is no role "${roleId}".`);
      }
      await this.#store.savePersonalRoleSettings(
        roleId,
        personalSettingsSchema.parse(settings),
      );
      this.#host.notify("role-settings-updated");
    });
  }

  getKnownTools(): Promise<KnownTools> {
    return this.#store.getKnownTools();
  }

  /** Returns whether something changed. Skills and servers can arrive at the same time. */
  async changeKnownTools(
    change: (known: KnownTools) => KnownTools,
  ): Promise<boolean> {
    return this.#store.runExclusive(async () => {
      const known = await this.#store.getKnownTools();
      const next = change(known);
      if (JSON.stringify(next) === JSON.stringify(known)) return false;
      await this.#store.saveKnownTools(next);
      return true;
    });
  }

  /** The built-in agents of the open or named initiative. */
  async listRoles(): Promise<RoleCatalog> {
    const { playbookId } = await this.#store.getInitiative();
    return this.#host.rolesOf(playbookId);
  }
}
