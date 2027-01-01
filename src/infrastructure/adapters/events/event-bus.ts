import type { Signal } from "../../../model/index.ts";
import type { ClientVersion } from "../../protocol/client-version.ts";

export type LiveEvent =
  | {
      readonly type: "workspace-updated";
      readonly at: string;
      readonly reason: string;
      /** Which ones changed, by id or local name. Missing if it is about the workspace. */
      readonly initiatives?: readonly string[];
    }
  | { readonly type: "signal-emitted"; readonly signal: Signal }
  /** Somebody opened the UI, or closed it. */
  | { readonly type: "people-changed" }
  /** Somebody may do more or less than before. */
  | { readonly type: "access-changed" }
  /** The browser gets other code or styles than before. */
  | { readonly type: "client-changed"; readonly clientVersion: ClientVersion };

export interface EventBus {
  publish(event: LiveEvent): void;
  subscribe(listener: (event: LiveEvent) => void): () => void;
}
