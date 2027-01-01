/** Lets a Playbook or an extension show a file of the project, which is beside the workspace. */
import { isAbsolute, join, relative, sep } from "node:path";
import { isSecretDotenv } from "../shared/dotenv.ts";
import type { Disk } from "./persistence/disk.ts";

const MAX_LENGTH = 1_000_000;

/** Null if it is not there, or if nobody should see it: a secret, or something outside. */
export async function readProjectFile(
  project: string,
  path: string,
  disk: Disk,
): Promise<string | null> {
  try {
    const root = await disk.realPath(project);
    // A link could lead outside, or to a file with secrets.
    const real = relative(root, await disk.realPath(join(root, path)));
    const isOutside = real.startsWith("..") || isAbsolute(real);
    const isHidden = real.split(sep).some((name) => name.startsWith("."));
    if (isOutside || isHidden || isSecretDotenv(real)) return null;
    const text = await disk.read(join(root, real));
    return text.length > MAX_LENGTH ? null : text;
  } catch {
    return null;
  }
}
