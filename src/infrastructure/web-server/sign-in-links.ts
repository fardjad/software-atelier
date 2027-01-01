/** The links that sign in the user of this machine. Only the program that runs the web app gets one. */
import type { Access } from "../shared/access.ts";

export interface SignInLinks {
  /** Null if your browser is signed in at this address already. */
  readonly first: () => Promise<string | null>;
  /** A new one in any case. The one before stops working. */
  readonly make: () => Promise<string>;
  /** Whether nobody has used it, and it is not too old. */
  readonly works: (link: string) => Promise<boolean>;
}

const START = "#token=";

/** The code is behind the `#`, which a browser sends to nobody. */
export const linkWith = (address: string, code: string): string =>
  `${address}/${START}${code}`;

export function signInLinks(
  { signIn }: Access,
  options: { readonly address: string; readonly workspaceDir: string },
): SignInLinks {
  const { address, workspaceDir } = options;
  const make = async () => {
    const code = await signIn.printedLink(await nameInGit(workspaceDir));
    return linkWith(address, code);
  };
  return {
    make,
    first: async () => ((await signIn.isSignedIn(address)) ? null : make()),
    works: (link) =>
      signIn.preview(link.slice(link.indexOf(START) + START.length)).then(
        () => true,
        () => false,
      ),
  };
}

/** Only a suggestion, which you can change when you sign in. */
async function nameInGit(folder: string): Promise<string> {
  try {
    const child = Bun.spawn(["git", "config", "--get", "user.name"], {
      cwd: folder,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return (await new Response(child.stdout).text()).trim();
  } catch {
    return "";
  }
}
