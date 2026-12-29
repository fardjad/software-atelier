import type { Comment } from "../../../../model/index.ts";

export interface CommentStore {
  listComments(): Promise<readonly Comment[]>;
  saveComment(comment: Comment): Promise<void>;
  deleteComment(id: string): Promise<void>;
}
