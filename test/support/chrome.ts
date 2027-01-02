import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * On Windows, Chrome signs in with an empty password once for each new profile, to see whether the
 * user has one. Ten of these failed sign-ins lock the user out. This profile says that Chrome
 * already did it, after any change of the password.
 */
const LOCAL_STATE = {
  password_manager: {
    os_password_blank: false,
    os_password_last_changed: "9000000000000000000",
  },
};

/**
 * A browser without a window, in a profile of its own. There can be one in each process. The
 * profile stays in `folder`, because Windows can keep it open until this process ends.
 */
export async function openChrome(
  folder = tmpdir(),
  options: Pick<Bun.WebView.ConstructorOptions, "console"> = {},
) {
  const directory = await mkdtemp(join(folder, "atelier-chrome-"));
  await writeFile(join(directory, "Local State"), JSON.stringify(LOCAL_STATE));
  return new Bun.WebView({
    width: 1400,
    height: 900,
    // Without `url`, Bun connects to a browser that somebody uses, if it finds one.
    backend: { type: "chrome", url: false },
    dataStore: { directory },
    ...options,
  });
}
