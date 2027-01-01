/** The comments of the user and of agents, and sending those that wait. */
import {
  type ActorRef,
  anchorInSavedPage,
  type Comment,
  type CommentContext,
  type CommentTarget,
  threadOf as commentThreadOf,
  isPerson,
  isSameActor,
  type PhaseId,
  type Signal,
  type SignalTarget,
} from "../../../model/index.ts";
import { AccessDeniedError } from "../../access/index.ts";
import { type Senders, wordsOf } from "../senders.ts";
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
  readonly #senders: Senders;

  constructor(ports: {
    readonly store: CommentStore;
    readonly host: CommentHost;
    readonly senders: Senders;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
    this.#senders = ports.senders;
  }

  async addComment(input: {
    readonly phase: PhaseId;
    readonly target: CommentTarget;
    readonly body: string;
    /** Only counts without a login. Then nothing else says who it is. */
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
      const actor = this.#host.actor();
      const comment: Comment = {
        id: makeId("cmt"),
        phase: input.phase,
        target,
        // Everything but the key of a browser can be in the hands of an agent.
        author: actor
          ? isPerson(actor)
            ? "human"
            : "agent"
          : (input.author ?? "human"),
        ...(actor ? { actor } : {}),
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
      this.#host.notify("comment-added", `Commented on ${aboutOf(comment)}`);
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
      const isEdited = patch.body !== undefined && patch.body !== prev.body;
      if (isEdited) this.#checkMayEdit(prev);
      if (!isEdited || patch.status !== undefined) this.#checkMayClose(prev);
      const actor = this.#host.actor();
      const now = nowIso();
      const { unfinished, signalId, ...rest } = prev;
      const updated: Comment = {
        ...rest,
        ...(unfinished && patch.status === undefined ? { unfinished } : {}),
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        ...(isEdited && actor ? { editedBy: actor } : {}),
        // Nobody sent the new words yet.
        ...(signalId && !(isEdited && actor) ? { signalId } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.resolutionNote !== undefined
          ? { resolutionNote: patch.resolutionNote }
          : {}),
        updatedAt: now,
        ...(patch.status === "resolved" ? { resolvedAt: now } : {}),
      };
      await this.#store.saveComment(updated);
      const what = patch.status === "resolved" ? "Closed" : "Changed";
      this.#host.notify(
        "comment-updated",
        `${what} a comment on ${aboutOf(updated)}`,
      );
      return updated;
    });
  }

  async deleteComment(id: string): Promise<void> {
    return this.#host.changeSource(async () => {
      const comment = (await this.#store.listComments()).find(
        (c) => c.id === id,
      );
      if (comment) this.#checkMayClose(comment);
      await this.#store.deleteComment(id);
      this.#host.notify(
        "comment-updated",
        comment && `Deleted a comment on ${aboutOf(comment)}`,
      );
    });
  }

  /**
   * Sends the comments that whoever asks wrote. Others are only sent if `read` has them with the
   * words that they have now, so that nobody sends something that they have not read.
   */
  async sendQueuedComments(
    target: SignalTarget = "workspace",
    read?: readonly Pick<Comment, "id" | "body">[],
  ): Promise<Signal | null> {
    return this.#host.change(async () => {
      const comments = await this.#store.listComments();
      const queued: Comment[] = [];
      for (const comment of comments.filter(isQueued)) {
        if (Boolean(comment.context?.selfDev) !== (target === "self-dev")) {
          continue;
        }
        const isWanted = read
          ? read.some((r) => r.id === comment.id && r.body === comment.body)
          : await this.#isOwn(comment);
        if (isWanted) queued.push(comment);
      }
      if (read && queued.length < new Set(read.map((r) => r.id)).size) {
        throw new Error(
          "A comment was changed, or does not wait to be sent any more. Nothing was sent. Read it again.",
        );
      }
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

  /** The comments that `sendQueuedComments` leaves out unless somebody names them. */
  async queuedByOthers(
    comments: readonly Comment[],
  ): Promise<readonly string[]> {
    const others: string[] = [];
    for (const comment of comments) {
      if (isQueued(comment) && !(await this.#isOwn(comment))) {
        others.push(comment.id);
      }
    }
    return others;
  }

  /**
   * Whether whoever asks wrote every word of a comment themselves. One written with a key that
   * somebody ended does not count, because it can be from whoever stole the key.
   */
  async #isOwn(comment: Comment): Promise<boolean> {
    const actor = this.#host.actor();
    if (!actor) return true;
    const words = wordsOf(comment);
    return (
      isPerson(actor) &&
      words.length > 0 &&
      words.every((by) => isSameActor(by, actor)) &&
      (await this.#senders.areTrusted(words))
    );
  }

  /** The words of a person stay their own. An admin can change them, which the comment says. */
  #checkMayEdit({ actor: author }: Comment): void {
    const actor = this.#host.actor();
    if (!actor || this.#host.may("admin")) return;
    if (author && isAuthor(actor, author) && !speaksFor(author, actor)) return;
    throw new AccessDeniedError(
      "Only its author or an admin can change the words of a comment. Nothing was changed.",
    );
  }

  /** Its author, or somebody who may decide, resolves and deletes a comment. So can their CLI. */
  #checkMayClose({ actor: author }: Comment): void {
    const actor = this.#host.actor();
    if (!actor || this.#host.may("decide")) return;
    if (author && isAuthor(actor, author)) return;
    throw new AccessDeniedError(
      "Only the author of a comment, or somebody who may decide, can do this. Nothing was changed.",
    );
  }
}

const isQueued = ({ status }: Comment) => status === "queued";
const isAuthor = (actor: ActorRef, author: ActorRef) =>
  actor.actorId === author.actorId;
/** Whether an agent would change what a person said, with another key of that person. */
const speaksFor = (author: ActorRef, actor: ActorRef) =>
  isPerson(author) && !isPerson(actor);

const aboutOf = ({ target }: Pick<Comment, "target">): string =>
  `"${target.label ?? target.id}"`;
