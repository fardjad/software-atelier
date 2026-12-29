/** What is unfinished already, so that nothing is sent twice. */
export interface SendQueue {
  unfinishedOrigins(kind: string): Promise<readonly string[]>;
}
