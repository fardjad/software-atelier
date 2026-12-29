/** Who asks for work. Claiming takes it, and routing decides what it gets. */

/** Optional warm-context affinity filter for claiming compatible tasks in the same series. */
export interface TaskAffinity {
  readonly series: string;
  readonly contextGroup?: string;
  readonly afterOriginId?: string;
}

/** An instance of a built-in agent that asks for work. */
export interface InstanceClaimant {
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
export interface ExternalClaimant {
  readonly external: true;
  readonly initiativeId: string;
  readonly agent: string;
  /** Without them, it takes all roles. */
  readonly roles?: readonly string[];
}

export type Claimant = InstanceClaimant | ExternalClaimant;
