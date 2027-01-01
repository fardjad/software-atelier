/** Notices when keys and permissions change, also through another web app, or only with time. */
import { SigningKeyChangedError } from "../../application/access/index.ts";
import type { Access } from "../shared/access.ts";
import { TIMERS, type Timers } from "../shared/timers.ts";

/** A key also ends without a change, once it is too old. */
const INTERVAL_MS = 15_000;
/** One change can arrive as several. */
const WAIT_MS = 20;

export function watchKeys(
  { registry, signingKey }: Access,
  handlers: {
    readonly onChange: () => Promise<void>;
    /** Here or in another web app, an admin made one that this web app can use. */
    readonly onNewSigningKey: () => void;
    /** Another web app uses a new signing key that this one cannot have. */
    readonly onLost: (error: SigningKeyChangedError) => void;
  },
  timers: Timers = TIMERS,
): () => void {
  let publicKey: string | undefined;
  const check = async () => {
    let isNew: boolean;
    try {
      const now = await signingKey.current(await registry.read());
      isNew = publicKey !== undefined && publicKey !== now.publicKey;
      publicKey = now.publicKey;
    } catch (err) {
      if (err instanceof SigningKeyChangedError) handlers.onLost(err);
      else console.error("[atelier] the keys could not be read:", err);
      return;
    }
    if (isNew) handlers.onNewSigningKey();
    await handlers.onChange();
  };
  let stopWaiting = () => {};
  const run = () =>
    void check().catch((err) =>
      console.error("[atelier] a connection could not be checked:", err),
    );
  run();
  const stopWatching = registry.watch(() => {
    stopWaiting();
    stopWaiting = timers.after(WAIT_MS, run);
  });
  const stopChecking = timers.every(INTERVAL_MS, run);
  return () => {
    stopWatching();
    stopWaiting();
    stopChecking();
  };
}
