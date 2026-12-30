export interface EmbeddedAssets {
  readonly name: string;
  readonly version: string;
  readonly atelierFiles: Readonly<Record<string, string>>;
  readonly skillMd: string;
  readonly thirdPartyLicensesMd: string;
  readonly clientJs: string;
  readonly clientSourceMap: string;
  readonly stylesCss: string;
  readonly tailwindThemeCss: string;
  readonly tailwindUtilitiesCss: string;
  /** The files that Pi reads, by their place in its package, and where they are embedded. */
  readonly piFiles: Readonly<Record<string, string>>;
}

/** Makes the standalone program an instance of an agent. */
export const INSTANCE_ARGUMENT = "--atelier-instance";

let embeddedAssets: EmbeddedAssets | null = null;

export function setEmbeddedAssets(assets: EmbeddedAssets): void {
  embeddedAssets = assets;
}

export function getEmbeddedAssets(): EmbeddedAssets | null {
  return embeddedAssets;
}
