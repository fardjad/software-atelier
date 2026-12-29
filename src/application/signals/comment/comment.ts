/** The comments of the user and of agents, and sending those that wait. */
import {
  anchorInSavedPage,
  type Comment,
  type CommentContext,
  type CommentTarget,
  threadOf as commentThreadOf,
  type PhaseId,
  type Signal,
  type SignalTarget,
} from "../../../model/index.ts";
import { makeId, nowIso } from "../signal-rules.ts";
import { threadFor } from "../threads.ts";
import type { CommentHost } from "./ports/host.ts";
import type { CommentStore } from "./ports/store.ts";

/** The size of the window only helps an agent if the comment is about a place on the screen. */
function contextFor(
  target: CommentTarget,
  context: CommentContext,
): CommentContext {
  if (
    context.selfDev ||
    target.kind === "ui-element" ||
    target.kind === "screen-region"
  ) {
    return context;
  }
  const { viewport: _, ...rest } = context;
  return rest;
}

/** Now, or right after the last comment, because the time decides their order. */
const timeAfter = (comments: readonly Comment[]): string => {
  const now = Date.now();
  const last = Math.max(
    0,
    ...comments
      .map((c) => Date.parse(c.createdAt))
      // The clock of somebody else can be wrong.
      .filter((time) => time < now + 1000),
  );
  return new Date(Math.max(now, last + 1)).toISOString();
};

export class Comments {
  readonly #store: CommentStore;
  readonly #host: CommentHost;

  constructor(ports: {
    readonly store: CommentStore;
    readonly host: CommentHost;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
  }

  async addComment(input: {
    readonly phase: PhaseId;
    readonly target: CommentTarget;
    readonly body: string;
    readonly author?: "human" | "agent";
    readonly status?: Comment["status"];
    readonly context?: CommentContext;
    readonly agent?: string;
    readonly replyTo?: string;
  }): Promise<Comment> {
    return this.#host.change(async () => {
      let target = input.target;
      const sel = target.textSelection;
      if (
        !input.replyTo &&
        !input.context?.selfDev &&
        target.kind === "text-selection" &&
        sel?.pageSlug &&
        sel.inSavedContent === true &&
        sel.savedAnchor === undefined
      ) {
        const page = await this.#host.getPage(sel.pageSlug);
        if (page && anchorInSavedPage(page, sel)) {
          target = {
            ...target,
            textSelection: { ...sel, savedAnchor: true },
          };
        }
      }
      const comment: Comment = {
        id: makeId("cmt"),
        phase: input.phase,
        target,
        author: input.author ?? "human",
        body: input.body,
        status: input.status ?? "queued",
        ...(input.context
          ? { context: contextFor(input.target, input.context) }
          : {}),
        ...(input.agent ? { agent: input.agent } : {}),
        ...(input.replyTo ? { replyTo: input.replyTo } : {}),
        createdAt: timeAfter(await this.#store.listComments()),
      };
      await this.#store.saveComment(comment);
      this.#host.notify("comment-added");
      return comment;
    });
  }

  /** Adds a comment to the thread of another one. It is about the same thing. */
  async replyToComment(
    id: string,
    input: { readonly body: string; readonly agent?: string },
  ): Promise<Comment> {
    return this.#host.change(async () => {
      const comments = await this.#store.listComments();
      const comment = comments.find((c) => c.id === id);
      if (!comment) throw new Error(`Comment "${id}" not found`);
      const { phase, target, context } = comment;
      return this.addComment({
        ...input,
        phase,
        target,
        ...(context ? { context } : {}),
        replyTo: commentThreadOf(comment),
      });
    });
  }

  async updateComment(
    id: string,
    patch: {
      readonly body?: string;
      readonly status?: Comment["status"];
      readonly resolutionNote?: string;
    },
  ): Promise<Comment> {
    return this.#host.changeSource(async () => {
      const prev = (await this.#store.listComments()).find((c) => c.id === id);
      if (!prev) throw new Error(`Comment "${id}" not found`);
      const now = nowIso();
      const { unfinished, ...rest } = prev;
      const updated: Comment = {
        ...rest,
        ...(unfinished && patch.status === undefined ? { unfinished } : {}),
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.resolutionNote !== undefined
          ? { resolutionNote: patch.resolutionNote }
          : {}),
        updatedAt: now,
        ...(patch.status === "resolved" ? { resolvedAt: now } : {}),
      };
      await this.#store.saveComment(updated);
      this.#host.notify("comment-updated");
      return updated;
    });
  }

  async deleteComment(id: string): Promise<void> {
    return this.#host.changeSource(async () => {
      await this.#store.deleteComment(id);
      this.#host.notify("comment-updated");
    });
  }

  async sendQueuedComments(
    target: SignalTarget = "workspace",
  ): Promise<Signal | null> {
    return this.#host.change(async () => {
      const comments = await this.#store.listComments();
      const queued = comments.filter(
        (c) =>
          c.status === "queued" &&
          Boolean(c.context?.selfDev) === (target === "self-dev"),
      );
      if (queued.length === 0) return null;

      const signal = await this.#host.send({
        signalTarget: target,
        tasks: queued.map((c) => ({
          action: target === "self-dev" ? "self-dev-edit" : "comment",
          phase: c.phase,
          target: c.target,
          message: c.body,
          ...(c.agent ? { chosenAgent: c.agent } : {}),
          ...threadFor(comments, c),
          origin: { kind: "comment", id: c.id },
          ...(c.context ? { metadata: { context: c.context } } : {}),
        })),
      });

      for (const c of queued) {
        await this.#store.saveComment({
          ...c,
          status: "sent",
          signalId: signal.id,
        });
      }
      this.#host.notify("comment-updated");
      return signal;
    });
  }
}
