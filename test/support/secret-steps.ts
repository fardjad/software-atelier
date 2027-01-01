/** What Atelier needs from a password store. The real one and the one of the tests have to agree. */
import type { SecretStore } from "../../src/infrastructure/adapters/secret-store.ts";

export async function useSecrets(
  store: SecretStore,
): Promise<readonly (string | null)[]> {
  const found = [await store.get("first")];
  const read = async (name: string) => found.push(await store.get(name));
  await store.set("first", "secret");
  await store.set("models/ü/second", ' "quoted" \n ü ');
  await read("first");
  await read("models/ü/second");
  await store.set("first", "another");
  await read("first");
  await store.delete("first");
  await read("first");
  // Nothing happens if it is gone already.
  await store.delete("first");
  await store.delete("models/ü/second");
  return found;
}

export const FOUND = [
  null,
  "secret",
  ' "quoted" \n ü ',
  "another",
  null,
] as const;
