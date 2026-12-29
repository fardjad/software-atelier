import type { EvaluatedImpact } from "../../../model/index.ts";
import type { ImpactContent } from "./ports/content.ts";

export class ReadImpact {
  readonly #content: ImpactContent;

  constructor(ports: { readonly content: ImpactContent }) {
    this.#content = ports.content;
  }

  async getImpact(): Promise<EvaluatedImpact> {
    return (await this.#content.snapshot()).impact;
  }
}
