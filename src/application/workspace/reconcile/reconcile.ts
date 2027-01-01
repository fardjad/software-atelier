import {
  type ArtifactId,
  reconcileArtifactsWith,
  recordArtifactBaseline,
} from "../../../model/index.ts";
import { dependencyInput } from "../dependencies.ts";
import type { ReconcileHost } from "./ports/host.ts";
import type { ReconcilePlaybooks } from "./ports/playbooks.ts";
import type { ReconcileStore } from "./ports/store.ts";

export class Reconcile {
  readonly #store: ReconcileStore;
  readonly #host: ReconcileHost;
  readonly #playbooks: ReconcilePlaybooks;

  constructor(ports: {
    readonly store: ReconcileStore;
    readonly host: ReconcileHost;
    readonly playbooks: ReconcilePlaybooks;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
    this.#playbooks = ports.playbooks;
  }

  async markArtifactsReconciled(ids?: readonly ArtifactId[]): Promise<{
    readonly reconciled: readonly ArtifactId[];
    readonly driftedCount: number;
    readonly upToDateCount: number;
  }> {
    return this.#host.change(async () => {
      const snap = await this.#store.getSnapshot();
      const leftOut = new Map(
        snap.drift.nodes.flatMap((n) =>
          n.noReconcile ? [[n.id, n.noReconcile] as const] : [],
        ),
      );
      const named = ids?.find((id) => leftOut.has(id));
      if (named) {
        throw new Error(
          `Nothing was reconciled, because Reconcile leaves out "${named}". ${leftOut.get(named)}`,
        );
      }
      const targetIds =
        ids && ids.length > 0
          ? ids
          : snap.drift.nodes.map((n) => n.id).filter((id) => !leftOut.has(id));
      await this.#store.saveDependencyBaseline(
        recordArtifactBaseline(
          dependencyInput(snap, this.#playbooks),
          await this.#store.getDependencyBaseline(),
          targetIds,
          new Date().toISOString(),
          this.#host.actor(),
        ),
      );
      const updated = await this.#store.getSnapshot();
      const [first] = targetIds;
      const what =
        targetIds.length === 1
          ? first
          : `${targetIds.length} pages and records`;
      this.#host.notify("workspace-updated", `Reconciled ${what}`);
      return {
        reconciled: targetIds,
        driftedCount: updated.drift.driftedCount,
        upToDateCount: updated.drift.upToDateCount,
      };
    });
  }

  /**
   * Reconciles each artifact with the listed upstreams, and with nothing else. The caller holds
   * the write lock.
   */
  async reconcileWith(
    alignments: Readonly<Record<ArtifactId, readonly ArtifactId[]>>,
  ): Promise<void> {
    const snap = await this.#store.getSnapshot();
    await this.#store.saveDependencyBaseline(
      reconcileArtifactsWith(
        dependencyInput(snap, this.#playbooks),
        await this.#store.getDependencyBaseline(),
        alignments,
        new Date().toISOString(),
        this.#host.actor(),
      ),
    );
    this.#host.notify("workspace-updated");
  }
}
