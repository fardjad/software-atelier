export interface ExtensionCodes {
  /** Identifies all code that the extension runs now. Null if there is no such extension. */
  digestOf(name: string): Promise<string | null>;
}
