/** Who asks for work. Claiming takes it, and routing decides what it gets. */

import type { ActorRef } from "../../model/index.ts";

/** Optional warm-context affinity filter for claiming compatible tasks in the same series. */
export interface TaskAffinity {
  readonly series: string;
  readonly contextGroup?: string;
  readonly afterOriginId?: string;
}

interface HasKey {
  /** Whose key asks. Missing without a login. */
  readonly actor?: ActorRef;
}

/** An instance of a built-in agent that asks for work. */
export interface InstanceClaimant extends HasKey {
  readonly agent: string;
  readonly instance: string;
  readonly initiativeId: string;
  /** Only replies in these threads, because the instance still has their context. */
  readonly threads?: readonly string[];
  /** Another instance still has the context of these threads. */
  readonly notThreads?: readonly string[];
  /** Only tasks compatible with an idle instance's warm context. */
  readonly affinity?: TaskAffinity;
}

/** An agent of the user that asks for work with its listener. */
export interface ExternalClaimant extends HasKey {
  readonly external: true;
  readonly initiativeId: string;
  readonly agent: string;
  /** Without them, it takes all roles. */
  readonly roles?: readonly string[];
}

export type Claimant = InstanceClaimant | ExternalClaimant;
