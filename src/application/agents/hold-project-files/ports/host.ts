export interface ProjectFilesHost {
  notify(reason: string): void;
  inInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
}
