import { resolve } from "node:path";
import { buildClient } from "../src/infrastructure/adapters/build-client.ts";

if (import.meta.main) {
  const wsIdx = Bun.argv.indexOf("--workspace");
  const wsArg =
    wsIdx >= 0 ? Bun.argv[wsIdx + 1] : process.env.ATELIER_WORKSPACE;
  const outIdx = Bun.argv.indexOf("--out");
  const outArg = outIdx >= 0 ? Bun.argv[outIdx + 1] : undefined;
  const production =
    Bun.argv.includes("--prod") || Bun.argv.includes("--production");
  await buildClient({
    ...(wsArg ? { workspaceDir: resolve(wsArg) } : {}),
    ...(outArg ? { outDir: resolve(outArg) } : {}),
    ...(production ? { production } : {}),
  });
  const displayOut = outArg ?? ".tmp";
  console.log(`Built ${displayOut}/client.js and ${displayOut}/styles.css`);
}
