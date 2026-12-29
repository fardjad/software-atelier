/** The password store of the system. */
export interface SecretStore {
  /** Fails if this machine has no password store. */
  readonly get: (name: string) => Promise<string | null>;
  readonly set: (name: string, value: string) => Promise<void>;
  readonly delete: (name: string) => Promise<void>;
}

const SERVICE = "software-atelier";

export function systemSecretStore(): SecretStore {
  // Older versions of Bun do not have it, although their types would say so.
  const secrets = (Bun as { secrets?: typeof Bun.secrets }).secrets;
  if (typeof secrets?.get !== "function") {
    throw new Error(
      `Bun ${Bun.version} cannot use the password store of your system. Update Bun to run the controller.`,
    );
  }
  return {
    get: (name) => secrets.get({ service: SERVICE, name }),
    set: (name, value) => secrets.set({ service: SERVICE, name, value }),
    delete: async (name) => {
      await secrets.delete({ service: SERVICE, name });
    },
  };
}
