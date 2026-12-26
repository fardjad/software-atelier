export interface EmbeddedAssets {
  readonly name: string;
  readonly version: string;
  readonly skillMd: string;
  readonly thirdPartyLicensesMd: string;
  readonly clientJs: string;
  readonly clientSourceMap: string;
  readonly stylesCss: string;
  readonly tailwindThemeCss: string;
  readonly tailwindUtilitiesCss: string;
}

let embeddedAssets: EmbeddedAssets | null = null;

export function setEmbeddedAssets(assets: EmbeddedAssets): void {
  embeddedAssets = assets;
}

export function getEmbeddedAssets(): EmbeddedAssets | null {
  return embeddedAssets;
}
