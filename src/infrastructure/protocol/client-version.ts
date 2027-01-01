/** The parts of what runs in the browser. Each one can be replaced without loading the page again. */
export interface ClientVersion {
  /** The code of Atelier and its Playbook. */
  readonly code: string;
  readonly styles: string;
  /** The code and the styles of all extensions. Empty if there are none. */
  readonly extensions: string;
}
